// Copies par compte des données locales hors transactions : lexique, budgets, alertes, historique de l'assistant.
// Chaque écriture ajoute un événement « record » à la file d'envoi (dans la même transaction Dexie que l'écriture).
// Le serveur garde la version la plus récente ; une suppression est une marque (deletedAt), jamais un effacement.

import { enqueueEvent } from './outbox';

export type RecordStore = 'lexicon' | 'budget' | 'budgetAlert' | 'alertState' | 'assistantMessage';

export interface RemoteRecord {
  store: RecordStore;
  id: string;
  updatedAt: string;
  deletedAt?: string | null;
  payload: Record<string, unknown>;
}

// À appeler à l'intérieur d'une db.transaction incluant db.outbox.
export async function enqueueRecord(
  store: RecordStore,
  id: string,
  updatedAt: string,
  payload: object,
  deletedAt?: string,
): Promise<void> {
  await enqueueEvent('record', 'upsert', {
    store,
    id,
    updatedAt,
    deletedAt: deletedAt ?? null,
    payload,
  });
}
