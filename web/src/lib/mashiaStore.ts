// Écritures du projet Mashia. Chaque écriture ajoute un événement à la file d'envoi, dans la même transaction Dexie.
// Les montants sont des entiers en GNF. Les messages d'erreur sont destinés à l'écran (français, sans emoji).

import { db, type MashiaCharge, type MashiaProduct, type MashiaPurchase, type MashiaSale, type Transaction } from '../db';
import { localDate } from '../format';
import { isValidEmail } from './email';
import { requestSync } from './sync/engine';
import { enqueueEvent } from './sync/outbox';

const now = () => new Date().toISOString();

function whole(value: number, label: string, min = 0): number {
  if (!Number.isFinite(value) || value < min) throw new Error(`${label} invalide.`);
  return Math.round(value);
}

function text(value: string | undefined, max: number): string | undefined {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? undefined : trimmed.slice(0, max);
}

function requireText(value: string, label: string, max: number): string {
  const trimmed = value.trim();
  if (trimmed === '') throw new Error(`${label} : à renseigner.`);
  return trimmed.slice(0, max);
}

export interface ProductInput {
  id?: string;
  name: string;
  variant?: string;
  usualPrice: number;
  unitCost: number;
}

export async function saveProduct(input: ProductInput): Promise<string> {
  const stamp = now();
  const id = input.id ?? crypto.randomUUID();
  const existing = input.id ? await db.mashiaProducts.get(input.id) : undefined;
  const row: MashiaProduct = {
    id,
    name: requireText(input.name, 'Nom du produit', 80),
    variant: text(input.variant, 40),
    usualPrice: whole(input.usualPrice, 'Prix de vente'),
    unitCost: whole(input.unitCost, 'Coût de revient'),
    active: existing?.active ?? true,
    createdAt: existing?.createdAt ?? stamp,
    updatedAt: stamp,
  };
  await db.transaction('rw', db.mashiaProducts, db.outbox, async () => {
    await db.mashiaProducts.put(row);
    await enqueueEvent('mashia', 'upsert', { kind: 'product', row });
  });
  void requestSync();
  return id;
}

export interface SaleInput {
  date?: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  client?: string;
  paymentMode?: string;
  amountPaid: number;
}

// Vente : le coût de revient du produit est figé ici. Un montant payé inférieur au total crée une créance.
export async function recordSale(input: SaleInput): Promise<string> {
  const product = await db.mashiaProducts.get(input.productId);
  if (!product) throw new Error('Produit introuvable.');
  const quantity = whole(input.quantity, 'Quantité', 1);
  const unitPrice = whole(input.unitPrice, 'Prix unitaire');
  const total = quantity * unitPrice;
  const amountPaid = whole(input.amountPaid, 'Montant payé');
  if (amountPaid > total) throw new Error('Le montant payé dépasse le total de la vente.');
  const stamp = now();
  const row: MashiaSale = {
    id: crypto.randomUUID(),
    date: input.date || localDate(),
    productId: product.id,
    productName: product.name,
    quantity,
    unitPrice,
    unitCost: product.unitCost,
    client: text(input.client, 80),
    paymentMode: text(input.paymentMode, 40),
    amountPaid,
    createdAt: stamp,
    updatedAt: stamp,
  };
  await db.transaction('rw', db.mashiaSales, db.outbox, async () => {
    await db.mashiaSales.add(row);
    await enqueueEvent('mashia', 'create', { kind: 'sale', row });
  });
  void requestSync();
  return row.id;
}

export interface PurchaseInput {
  date?: string;
  nature: string;
  quantity: number;
  unit: string;
  totalPrice: number;
  supplier?: string;
}

export async function recordPurchase(input: PurchaseInput): Promise<string> {
  const stamp = now();
  // Quantité fractionnaire possible (2,5 kg) : elle n'est pas arrondie comme un montant.
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) throw new Error('Quantité invalide.');
  const row: MashiaPurchase = {
    id: crypto.randomUUID(),
    date: input.date || localDate(),
    nature: requireText(input.nature, 'Nature de la matière', 60),
    quantity: input.quantity,
    unit: requireText(input.unit, 'Unité', 20),
    totalPrice: whole(input.totalPrice, 'Prix total'),
    supplier: text(input.supplier, 80),
    createdAt: stamp,
    updatedAt: stamp,
  };
  await db.transaction('rw', db.mashiaPurchases, db.outbox, async () => {
    await db.mashiaPurchases.add(row);
    await enqueueEvent('mashia', 'create', { kind: 'purchase', row });
  });
  void requestSync();
  return row.id;
}

export interface ChargeInput {
  date?: string;
  nature: string;
  amount: number;
  recurring: boolean;
}

export async function recordCharge(input: ChargeInput): Promise<string> {
  const stamp = now();
  const row: MashiaCharge = {
    id: crypto.randomUUID(),
    date: input.date || localDate(),
    nature: requireText(input.nature, 'Nature de la charge', 60),
    amount: whole(input.amount, 'Montant'),
    recurring: input.recurring,
    createdAt: stamp,
    updatedAt: stamp,
  };
  await db.transaction('rw', db.mashiaCharges, db.outbox, async () => {
    await db.mashiaCharges.add(row);
    await enqueueEvent('mashia', 'create', { kind: 'charge', row });
  });
  void requestSync();
  return row.id;
}

// Prélèvement de l'exploitant : transfert côté Mashia, entrée côté personnel. Les deux écritures réussissent ensemble.
export async function recordWithdrawal(input: { date?: string; amount: number; note?: string }): Promise<string> {
  const amount = whole(input.amount, 'Montant', 1);
  const date = input.date || localDate();
  const stamp = now();
  const personal: Transaction = {
    id: crypto.randomUUID(),
    type: 'entree',
    amount,
    motif: 'Prélèvement Mashia',
    date,
    time: `${String(new Date().getHours()).padStart(2, '0')}:${String(new Date().getMinutes()).padStart(2, '0')}`,
    space: 'personnel',
    createdAt: stamp,
    updatedAt: stamp,
    syncStatus: 'pending',
    receiptSent: false,
  };
  const withdrawal = {
    id: crypto.randomUUID(),
    date,
    amount,
    note: text(input.note, 120),
    personalTransactionId: personal.id,
    createdAt: stamp,
    updatedAt: stamp,
  };
  await db.transaction('rw', [db.transactions, db.mashiaWithdrawals, db.outbox], async () => {
    await db.transactions.add(personal);
    await enqueueEvent('transaction', 'create', { ...personal });
    await db.mashiaWithdrawals.add(withdrawal);
    await enqueueEvent('mashia', 'create', { kind: 'withdrawal', row: withdrawal });
  });
  void requestSync();
  return withdrawal.id;
}

export type MashiaKind = 'sale' | 'purchase' | 'charge' | 'withdrawal';

// Suppression logique d'une ligne Mashia. Un prélèvement supprime aussi son entrée personnelle.
export async function deleteMashiaRow(kind: MashiaKind, id: string): Promise<void> {
  const stamp = now();
  if (kind === 'sale') {
    await db.transaction('rw', [db.mashiaSales, db.outbox], async () => {
      const row = await db.mashiaSales.get(id);
      if (!row) return;
      const updated = { ...row, deletedAt: stamp, updatedAt: stamp };
      await db.mashiaSales.put(updated);
      await enqueueEvent('mashia', 'delete', { kind, row: updated });
    });
  } else if (kind === 'purchase') {
    await db.transaction('rw', [db.mashiaPurchases, db.outbox], async () => {
      const row = await db.mashiaPurchases.get(id);
      if (!row) return;
      const updated = { ...row, deletedAt: stamp, updatedAt: stamp };
      await db.mashiaPurchases.put(updated);
      await enqueueEvent('mashia', 'delete', { kind, row: updated });
    });
  } else if (kind === 'charge') {
    await db.transaction('rw', [db.mashiaCharges, db.outbox], async () => {
      const row = await db.mashiaCharges.get(id);
      if (!row) return;
      const updated = { ...row, deletedAt: stamp, updatedAt: stamp };
      await db.mashiaCharges.put(updated);
      await enqueueEvent('mashia', 'delete', { kind, row: updated });
    });
  } else {
    await db.transaction('rw', [db.mashiaWithdrawals, db.transactions, db.outbox], async () => {
      const row = await db.mashiaWithdrawals.get(id);
      if (!row) return;
      const updated = { ...row, deletedAt: stamp, updatedAt: stamp };
      await db.mashiaWithdrawals.put(updated);
      await enqueueEvent('mashia', 'delete', { kind, row: updated });
      const personal = await db.transactions.get(row.personalTransactionId);
      if (personal && !personal.deletedAt) {
        await db.transactions.update(personal.id, { deletedAt: stamp, updatedAt: stamp, syncStatus: 'pending' });
        await enqueueEvent('transaction', 'delete', { ...personal, deletedAt: stamp, updatedAt: stamp, syncStatus: 'pending' });
      }
    });
  }
  void requestSync();
}

export interface SaleReceiptRequest {
  kind: 'queued' | 'already' | 'invalid' | 'missing';
}

// Reçu de vente par email : même chaîne que les reçus de dépense (rendu serveur, un reçu par vente).
export async function queueSaleReceipt(saleId: string, email: string): Promise<SaleReceiptRequest['kind']> {
  const address = email.trim();
  if (!isValidEmail(address)) return 'invalid';
  let outcome: SaleReceiptRequest['kind'] = 'queued';
  await db.transaction('rw', [db.mashiaSales, db.profile, db.outbox], async () => {
    const sale = await db.mashiaSales.get(saleId);
    if (!sale || sale.deletedAt) {
      outcome = 'missing';
      return;
    }
    if (sale.receiptJobId && sale.receiptStatus !== 'failed') {
      outcome = 'already';
      return;
    }
    const jobId = `receipt-${crypto.randomUUID()}`;
    await enqueueEvent('email', 'send', {
      jobId,
      kind: 'receipt',
      to: address,
      receipt: {
        transactionId: sale.id,
        date: sale.date,
        time: '00:00',
        label: `${sale.productName} × ${sale.quantity}`,
        category: 'Mashia',
        paymentMode: sale.paymentMode ?? '',
        amount: sale.amountPaid,
      },
    });
    await db.mashiaSales.update(sale.id, { receiptJobId: jobId, receiptStatus: 'queued' });
    const profile = await db.profile.get('me');
    if (!profile?.email) await db.profile.update('me', { email: address });
  });
  if (outcome === 'queued') void requestSync();
  return outcome;
}
