// Fusion des données du serveur dans la base locale (nouvel appareil, autre appareil du même compte, ou base locale perdue).
// Règles, pour ne rien perdre :
// - une ligne qui attend encore son envoi n'est jamais écrasée ;
// - la version la plus récente gagne ;
// - aucune ligne locale n'est effacée parce qu'elle manque sur le serveur : une suppression ne vient que d'une marque
//   (deletedAt) plus récente que la version locale.

import {
  db,
  type AlertState,
  type AssistantMessage,
  type Budget,
  type BudgetAlert,
  type LexiconEntry,
  type MashiaCharge,
  type MashiaProduct,
  type MashiaPurchase,
  type MashiaSale,
  type MashiaWithdrawal,
  type Transaction,
} from '../../db';
import type { RemoteProfile } from '../settingsSync';
import type { RemoteRecord } from './records';

export interface PullData {
  transactions: Record<string, unknown>[];
  /** Budgets de l'ancienne forme (appareils antérieurs) : ajoutés ou mis à jour, jamais retirés. */
  budgets: Budget[];
  mashia: { kind: string; row: Record<string, unknown> }[];
  /** Lexique, budgets, alertes et historique de l'assistant (copie par compte). */
  records?: RemoteRecord[];
  profile: RemoteProfile | null;
  serverTime: string;
}

type MashiaRow = MashiaProduct | MashiaSale | MashiaPurchase | MashiaCharge | MashiaWithdrawal;

export interface MergeResult {
  transactions: number;
  budgets: number;
  mashia: number;
  records: number;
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

// Applique un enregistrement distant. Renvoie true si la base locale a changé.
async function applyRecord(record: RemoteRecord): Promise<boolean> {
  const payload = record.payload ?? {};
  switch (record.store) {
    case 'lexicon': {
      const local = await db.lexicon.get(record.id);
      if (local && (local.updatedAt ?? '') >= record.updatedAt) return false;
      if (typeof payload.categoryId !== 'string') return false;
      const entry: LexiconEntry = {
        key: record.id,
        categoryId: payload.categoryId,
        uses: Number(payload.uses ?? 0),
        corrections: Number(payload.corrections ?? 0),
        updatedAt: record.updatedAt,
      };
      await db.lexicon.put(entry);
      return true;
    }
    case 'budget': {
      const local = await db.budgets.get(record.id);
      if (record.deletedAt) {
        // Suppression : seulement si la marque est plus récente que la version locale.
        if (local && (local.updatedAt ?? '') < record.updatedAt) {
          await db.budgets.delete(record.id);
          return true;
        }
        return false;
      }
      if (local && (local.updatedAt ?? '') >= record.updatedAt) return false;
      if (typeof payload.amount !== 'number') return false;
      const budget: Budget = {
        id: record.id,
        amount: payload.amount,
        updatedAt: record.updatedAt,
        ...(typeof payload.categoryId === 'string' ? { categoryId: payload.categoryId } : {}),
      };
      await db.budgets.put(budget);
      return true;
    }
    case 'budgetAlert': {
      // Une alerte ne change jamais : présente, elle n'est pas réécrite.
      if (await db.budgetAlerts.get(record.id)) return false;
      if (typeof payload.budgetId !== 'string') return false;
      await db.budgetAlerts.put({ ...(payload as unknown as BudgetAlert), id: record.id });
      return true;
    }
    case 'alertState': {
      const local = await db.alertStates.get(record.id);
      if (local && (local.updatedAt ?? '') >= record.updatedAt) return false;
      if (typeof payload.above !== 'boolean') return false;
      const state: AlertState = { key: record.id, above: payload.above, updatedAt: record.updatedAt };
      await db.alertStates.put(state);
      return true;
    }
    case 'assistantMessage': {
      // Suppression d'un message (conversation retirée ailleurs) : il n'est pas non plus recréé ici.
      if (record.deletedAt) return (await db.assistantMessages.where('uid').equals(record.id).delete()) > 0;
      // Message immuable, identifié par son uid : déjà présent, il n'est pas ajouté une seconde fois.
      if (await db.assistantMessages.where('uid').equals(record.id).first()) return false;
      if (typeof payload.conversation !== 'string' || typeof payload.text !== 'string') return false;
      const message: AssistantMessage = {
        uid: record.id,
        conversation: payload.conversation,
        role: payload.role === 'assistant' ? 'assistant' : 'user',
        text: payload.text,
        createdAt: String(payload.createdAt ?? record.updatedAt),
      };
      await db.assistantMessages.add(message);
      return true;
    }
    default:
      return false;
  }
}

export async function mergePull(data: PullData): Promise<MergeResult> {
  const waiting = await pendingIds();
  const result: MergeResult = { transactions: 0, budgets: 0, mashia: 0, records: 0 };

  await db.transaction(
    'rw',
    [
      db.transactions,
      db.budgets,
      db.mashiaProducts,
      db.mashiaSales,
      db.mashiaPurchases,
      db.mashiaCharges,
      db.mashiaWithdrawals,
      db.lexicon,
      db.budgetAlerts,
      db.alertStates,
      db.assistantMessages,
    ],
    async () => {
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

      // Budgets de l'ancienne forme : ajoutés ou mis à jour, jamais retirés (une absence ne prouve pas une suppression).
      // Un budget déjà daté localement est géré par les enregistrements : il n'est pas réécrit ici.
      for (const budget of data.budgets) {
        if (waiting.has(budget.id)) continue;
        const local = await db.budgets.get(budget.id);
        if (local?.updatedAt) continue;
        await db.budgets.put({ id: budget.id, categoryId: budget.categoryId, amount: budget.amount });
        result.budgets += 1;
      }

      // Les enregistrements sont appliqués dans l'ordre de leur date : l'historique de l'assistant reste chronologique.
      const records = [...(data.records ?? [])].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
      for (const record of records) {
        if (!record.id || waiting.has(record.id)) continue;
        if (await applyRecord(record)) result.records += 1;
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
    },
  );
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
