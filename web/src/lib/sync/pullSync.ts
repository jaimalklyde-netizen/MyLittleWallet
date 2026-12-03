// Fusion des données du serveur dans la base locale (nouvel appareil, ou autre appareil du même compte).
// Règles : une ligne qui attend encore son envoi n'est jamais écrasée ; la version la plus récente gagne ;
// un budget supprimé ailleurs disparaît ici, sauf s'il attend son envoi.

import { db, type Budget, type MashiaCharge, type MashiaProduct, type MashiaPurchase, type MashiaSale, type MashiaWithdrawal, type Transaction } from '../../db';
import type { RemoteProfile } from '../settingsSync';

export interface PullData {
  transactions: Record<string, unknown>[];
  budgets: Budget[];
  mashia: { kind: string; row: Record<string, unknown> }[];
  profile: RemoteProfile | null;
  serverTime: string;
}

type MashiaRow = MashiaProduct | MashiaSale | MashiaPurchase | MashiaCharge | MashiaWithdrawal;

export interface MergeResult {
  transactions: number;
  budgets: number;
  mashia: number;
}

// Identifiants encore en attente d'envoi : leurs versions locales font foi.
async function pendingIds(): Promise<Set<string>> {
  const pending = await db.outbox.where('status').equals('pending').toArray();
  const ids = new Set<string>();
  for (const event of pending) {
    const direct = event.payload.id;
    const nested = (event.payload.row as { id?: unknown } | undefined)?.id;
    if (typeof direct === 'string') ids.add(direct);
    if (typeof nested === 'string') ids.add(nested);
  }
  return ids;
}

export async function mergePull(data: PullData): Promise<MergeResult> {
  const waiting = await pendingIds();
  const result: MergeResult = { transactions: 0, budgets: 0, mashia: 0 };

  await db.transaction('rw', [db.transactions, db.budgets, db.mashiaProducts, db.mashiaSales, db.mashiaPurchases, db.mashiaCharges, db.mashiaWithdrawals], async () => {
    for (const row of data.transactions) {
      const id = String(row.id ?? '');
      if (!id || waiting.has(id)) continue;
      const local = await db.transactions.get(id);
      if (local && local.updatedAt >= String(row.updatedAt ?? '')) continue;
      const merged = {
        ...(row as unknown as Transaction),
        syncStatus: 'synced' as const,
        receiptSent: local?.receiptSent ?? false,
        receiptJobId: local?.receiptJobId,
        receiptStatus: local?.receiptStatus,
        receiptSentAt: local?.receiptSentAt,
      };
      await db.transactions.put(merged);
      result.transactions += 1;
    }

    const serverBudgets = new Set(data.budgets.map((budget) => budget.id));
    for (const budget of data.budgets) {
      if (waiting.has(budget.id)) continue;
      await db.budgets.put({ id: budget.id, categoryId: budget.categoryId, amount: budget.amount });
      result.budgets += 1;
    }
    for (const local of await db.budgets.toArray()) {
      if (!serverBudgets.has(local.id) && !waiting.has(local.id)) await db.budgets.delete(local.id);
    }

    for (const item of data.mashia) {
      const id = String(item.row.id ?? '');
      if (!id || waiting.has(id)) continue;
      const table = mashiaTable(item.kind);
      if (!table) continue;
      const local = (await table.get(id)) as MashiaRow | undefined;
      if (local && local.updatedAt >= String(item.row.updatedAt ?? '')) continue;
      const receipt = local && 'receiptJobId' in local ? { receiptJobId: local.receiptJobId, receiptStatus: local.receiptStatus, receiptSentAt: local.receiptSentAt } : {};
      await table.put({ ...(item.row as unknown as MashiaRow), ...receipt } as never);
      result.mashia += 1;
    }
  });
  return result;
}

function mashiaTable(kind: string) {
  switch (kind) {
    case 'product':
      return db.mashiaProducts;
    case 'sale':
      return db.mashiaSales;
    case 'purchase':
      return db.mashiaPurchases;
    case 'charge':
      return db.mashiaCharges;
    case 'withdrawal':
      return db.mashiaWithdrawals;
    default:
      return undefined;
  }
}
