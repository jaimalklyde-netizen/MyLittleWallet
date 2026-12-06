// Sauvegarde complète de l'appareil dans un fichier JSON, et restauration de ce fichier.
// La restauration ajoute ou met à jour (version la plus récente gagne) : elle n'efface jamais ce qui est déjà là.
// La file d'envoi n'est pas sauvegardée ; après restauration, tout repart vers le serveur.

import { db } from '../db';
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
}

export async function createBackup(now = new Date()): Promise<Backup> {
  const tables: Backup['tables'] = {};
  for (const name of TABLES) {
    tables[name] = (await db.table(name).toArray()) as Record<string, unknown>[];
  }
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now.toISOString(), tables };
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

// Renvoie le nombre de lignes ajoutées ou mises à jour.
export async function restoreBackup(backup: Backup): Promise<number> {
  let changed = 0;
  await db.transaction('rw', TABLES.map((name) => db.table(name)), async () => {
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
        if (local && stamp(local) >= stamp(row)) continue;
        await table.put(row);
        changed += 1;
      }
    }
  });
  if (changed > 0) await queueEverything();
  return changed;
}
