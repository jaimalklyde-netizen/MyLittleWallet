// Sauvegarde complète de l'appareil dans un fichier JSON, et restauration de ce fichier.
// La restauration ajoute ou met à jour (version la plus récente gagne) : elle n'efface jamais ce qui est déjà là.
// La file d'envoi n'est pas sauvegardée ; après restauration, tout repart vers le serveur.

import { db, type Profile } from '../db';
import { defaultCategory } from '../seed';
import { currentSnapshot, stableStringify, type SettingsSnapshot } from './settingsSync';
import { queueEverything } from './sync/fullUpload';

export const BACKUP_FORMAT = 'mylittlewallet-backup';
export const BACKUP_VERSION = 1;

const TABLES = [
  'categories',
  'transactions',
  'lexicon',
  'budgets',
  'budgetAlerts',
  'alertStates',
  'mashiaProducts',
  'mashiaSales',
  'mashiaPurchases',
  'mashiaCharges',
  'mashiaWithdrawals',
  'assistantMessages',
] as const;
type TableName = (typeof TABLES)[number];

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  tables: Partial<Record<TableName, Record<string, unknown>[]>>;
  /** Réglages, opérations récurrentes et objectifs. Jamais la session. Absent des premières sauvegardes. */
  settings?: Omit<SettingsSnapshot, 'categories'>;
  /** Photos de reçus, en base64. Absentes des premières sauvegardes. */
  photos?: { id: string; createdAt: string; type: string; data: string }[];
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function createBackup(now = new Date()): Promise<Backup> {
  const tables: Backup['tables'] = {};
  for (const name of TABLES) {
    tables[name] = (await db.table(name).toArray()) as Record<string, unknown>[];
  }
  const { categories: _categories, ...settings } = await currentSnapshot();
  void _categories; // déjà dans les tables
  const photos: NonNullable<Backup['photos']> = [];
  for (const { id, createdAt, blob } of await db.receipts.toArray()) {
    photos.push({ id, createdAt, type: blob.type, data: toBase64(new Uint8Array(await blob.arrayBuffer())) });
  }
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now.toISOString(), tables, settings, photos };
}

export function parseBackup(text: string): Backup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Ce fichier n’est pas une sauvegarde lisible.');
  }
  const backup = data as Backup;
  if (!backup || backup.format !== BACKUP_FORMAT || typeof backup.tables !== 'object') {
    throw new Error('Ce fichier n’est pas une sauvegarde MyLittleWallet.');
  }
  if (backup.version > BACKUP_VERSION) throw new Error('Sauvegarde faite par une version plus récente de l’application.');
  return backup;
}

function stamp(row: Record<string, unknown>): string {
  return String(row.updatedAt ?? row.createdAt ?? row.triggeredAt ?? '');
}

// Ajoute les éléments absents de la liste actuelle, repérés par leur identifiant.
function addMissing<T extends { id: string }>(current: T[] | undefined, saved: T[] | undefined): T[] | undefined {
  if (!saved?.length) return current;
  const known = new Set(current?.map(({ id }) => id));
  return [...(current ?? []), ...saved.filter(({ id }) => !known.has(id))];
}

// Réglages : complète ce qui manque. Un réglage déjà choisi sur l'appareil garde sa valeur.
async function restoreSettings(saved: Backup['settings']): Promise<number> {
  const current = await db.profile.get('me');
  if (!saved || !current) return 0;
  const { finance, paymentModes, typicalAmounts, ...simple } = saved;
  const known = Object.fromEntries(Object.entries(current).filter(([, value]) => value !== undefined));
  const next = {
    ...simple,
    ...known,
    paymentModes: [...new Set([...(current.paymentModes ?? []), ...(paymentModes ?? [])])],
    typicalAmounts: { ...typicalAmounts, ...current.typicalAmounts },
  } as Profile;
  if (finance) {
    // Appareil déjà utilisé : une opération absente y a peut-être été supprimée. Elle revient en pause, sinon ses mois
    // passés seraient recréés comme de vrais mouvements. Nouvel appareil : elle revient telle quelle.
    const recurring = current.finance?.recurring === undefined ? finance.recurring : finance.recurring?.map((r) => ({ ...r, active: false }));
    next.finance = {
      ...finance,
      ...current.finance,
      recurring: addMissing(current.finance?.recurring, recurring),
      goals: addMissing(current.finance?.goals, finance.goals),
      walletChecks: finance.walletChecks ? { ...finance.walletChecks, ...current.finance?.walletChecks } : current.finance?.walletChecks,
    };
  }
  const before = { ...current, paymentModes: current.paymentModes ?? [], typicalAmounts: current.typicalAmounts ?? {} };
  if (stableStringify(next) === stableStringify(before)) return 0;
  await db.profile.put(next);
  return 1;
}

// Renvoie le nombre de lignes ajoutées ou mises à jour.
export async function restoreBackup(backup: Backup): Promise<number> {
  let changed = 0;
  await db.transaction('rw', [...TABLES.map((name) => db.table(name)), db.profile, db.receipts], async () => {
    for (const name of TABLES) {
      const rows = backup.tables[name] ?? [];
      const table = db.table(name);
      for (const row of rows) {
        if (name === 'assistantMessages') {
          // Messages : clé locale auto-incrémentée ; on les repère par uid.
          const uid = row.uid as string | undefined;
          if (!uid || (await db.assistantMessages.where('uid').equals(uid).first())) continue;
          const { seq: _seq, ...rest } = row;
          void _seq;
          await table.add(rest);
          changed += 1;
          continue;
        }
        const key = row[table.schema.primKey.keyPath as string] as string | undefined;
        if (key === undefined) continue;
        const local = (await table.get(key)) as Record<string, unknown> | undefined;
        // Catégories : pas de date. Une catégorie de départ jamais modifiée ici reprend le nom choisi dans la sauvegarde.
        const untouched = name === 'categories' && local !== undefined
          && stableStringify(local) === stableStringify(defaultCategory(key)) && stableStringify(local) !== stableStringify(row);
        if (local && !untouched && stamp(local) >= stamp(row)) continue;
        await table.put(row);
        changed += 1;
      }
    }
    changed += await restoreSettings(backup.settings);
    for (const { id, createdAt, type, data } of backup.photos ?? []) {
      if (await db.receipts.get(id)) continue;
      await db.receipts.put({ id, createdAt, blob: new Blob([fromBase64(data)], { type }) });
      changed += 1;
    }
  });
  if (changed > 0) await queueEverything();
  return changed;
}
