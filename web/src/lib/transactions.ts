import { db, type Space, type Transaction, type TxType } from '../db';
import { localDate } from '../format';
import { enqueueEvent } from './sync/outbox';
import { enqueueRecord } from './sync/records';
import { requestSync } from './sync/engine';
import { motifKey } from './normalize';

// Écritures locales. Chaque écriture ajoute un événement à la file d'envoi, dans la même transaction Dexie :
// rien n'est perdu si l'appareil se coupe, et rien n'est envoyé deux fois (identifiant d'événement).

/** Position d'une opération : latitude, longitude et précision en mètres (voir lib/geo.ts). */
export interface TransactionLocation {
  lat: number;
  lon: number;
  accuracy: number;
}

export interface NewTransaction {
  type: TxType;
  amount: number;
  motif: string;
  categoryId?: string;
  date: string;
  paymentMode?: string;
  note?: string;
  space?: Space;
  location?: TransactionLocation;
}

function nowTime(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

async function queueTransaction(id: string, operation: 'create' | 'update' | 'delete'): Promise<void> {
  const row = await db.transactions.get(id);
  if (!row) return;
  await db.transactions.update(id, { syncStatus: 'pending' });
  await enqueueEvent('transaction', operation, { ...row, syncStatus: 'pending' });
}

export async function createTransaction(input: NewTransaction): Promise<string> {
  const now = new Date().toISOString();
  const tx: Transaction = {
    id: crypto.randomUUID(),
    type: input.type,
    amount: Math.round(input.amount),
    motif: input.motif.trim() || '',
    categoryId: input.categoryId,
    date: input.date || localDate(),
    time: nowTime(),
    paymentMode: input.paymentMode,
    note: input.note?.trim() || undefined,
    space: input.space ?? 'personnel',
    ...(input.location ? { lat: input.location.lat, lon: input.location.lon, geoAccuracy: input.location.accuracy } : {}),
    createdAt: now,
    updatedAt: now,
    syncStatus: 'pending',
    receiptSent: false,
  };
  await db.transaction('rw', db.transactions, db.outbox, db.profile, async () => {
    await db.transactions.add(tx);
    await enqueueEvent('transaction', 'create', { ...tx });
    if (input.paymentMode) await db.profile.update('me', { lastPaymentMode: input.paymentMode });
  });
  void requestSync();
  return tx.id;
}

export async function updateTransaction(id: string, patch: Partial<NewTransaction>): Promise<void> {
  const changes: Partial<Transaction> = { updatedAt: new Date().toISOString() };
  if (patch.type !== undefined) changes.type = patch.type;
  if (patch.amount !== undefined) changes.amount = Math.round(patch.amount);
  if (patch.motif !== undefined) changes.motif = patch.motif.trim();
  if (patch.categoryId !== undefined) changes.categoryId = patch.categoryId || undefined;
  if (patch.date !== undefined) changes.date = patch.date;
  if (patch.paymentMode !== undefined) changes.paymentMode = patch.paymentMode || undefined;
  if (patch.note !== undefined) changes.note = patch.note.trim() || undefined;
  await db.transaction('rw', db.transactions, db.outbox, async () => {
    await db.transactions.update(id, changes);
    await queueTransaction(id, 'update');
  });
  void requestSync();
}

// Suppression logique : l'entrée reste en base et peut être restaurée (bandeau « Annuler »).
export async function softDeleteTransaction(id: string): Promise<void> {
  await db.transaction('rw', db.transactions, db.outbox, async () => {
    await db.transactions.update(id, { deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    await queueTransaction(id, 'delete');
  });
  void requestSync();
}

export async function restoreTransaction(id: string): Promise<void> {
  await db.transaction('rw', db.transactions, db.outbox, async () => {
    await db.transactions.update(id, { deletedAt: undefined, updatedAt: new Date().toISOString() });
    await queueTransaction(id, 'update');
  });
  void requestSync();
}

// Position d'une opération déjà enregistrée. Passe par la file d'envoi, comme toute modification.
export async function setTransactionLocation(id: string, location: TransactionLocation): Promise<void> {
  await db.transaction('rw', db.transactions, db.outbox, async () => {
    await db.transactions.update(id, {
      lat: location.lat,
      lon: location.lon,
      geoAccuracy: location.accuracy,
      updatedAt: new Date().toISOString(),
    });
    await queueTransaction(id, 'update');
  });
  void requestSync();
}

// Apprentissage : le motif est associé à la catégorie choisie. Une correction (choix différent de la
// première suggestion) compte pour trois usages (cahier, section 6).
export async function learnFromChoice(motif: string, chosenCategoryId: string, suggestedFirst?: string): Promise<void> {
  const key = motifKey(motif);
  if (!key) return;
  const corrected = suggestedFirst !== undefined && suggestedFirst !== chosenCategoryId;
  const weight = corrected ? 3 : 1;
  const now = new Date().toISOString();
  await db.transaction('rw', [db.lexicon, db.outbox], async () => {
    const existing = await db.lexicon.get(key);
    const entry = {
      key,
      categoryId: chosenCategoryId,
      uses: (existing?.uses ?? 0) + weight,
      corrections: (existing?.corrections ?? 0) + (corrected ? 1 : 0),
      updatedAt: now,
    };
    await db.lexicon.put(entry);
    await enqueueRecord('lexicon', key, now, {
      categoryId: entry.categoryId,
      uses: entry.uses,
      corrections: entry.corrections,
    });
  });
  void requestSync();
}
