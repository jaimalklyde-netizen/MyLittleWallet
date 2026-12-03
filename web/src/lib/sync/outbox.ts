// File d'envoi locale (cahier, section 14). Chaque écriture ajoute un événement persistant, dans la même transaction Dexie.

import { db, type OutboxEvent } from '../../db';

export type OutboxEntity = OutboxEvent['entity'];
export type OutboxOperation = OutboxEvent['operation'];

// À appeler à l'intérieur d'une db.transaction incluant db.outbox : l'écriture et l'événement réussissent ou échouent ensemble.
export async function enqueueEvent(
  entity: OutboxEntity,
  operation: OutboxOperation,
  payload: object,
): Promise<string> {
  const id = crypto.randomUUID();
  await db.outbox.add({
    id,
    entity,
    operation,
    payload: payload as Record<string, unknown>,
    createdAt: new Date().toISOString(),
    attempts: 0,
    status: 'pending',
  });
  return id;
}

export function pendingCount(): Promise<number> {
  return db.outbox.where('status').equals('pending').count();
}
