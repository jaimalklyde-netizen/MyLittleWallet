import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../db';
import { MAX_REJECTED_ATTEMPTS, requeueRejected } from './engine';

function event(id: string, status: 'pending' | 'failed' | 'sent', attempts: number) {
  return { id, entity: 'record' as const, operation: 'upsert' as const, payload: { id }, createdAt: '2026-12-01T10:00:00.000Z', attempts, status };
}

beforeEach(async () => {
  await db.outbox.clear();
});

describe('événements rejetés par le serveur', () => {
  it('les rejoue, puis les laisse en échec après le plafond', async () => {
    await db.outbox.bulkAdd([event('a', 'failed', 0), event('b', 'failed', MAX_REJECTED_ATTEMPTS), event('c', 'pending', 0)]);
    await requeueRejected();
    const byId = Object.fromEntries((await db.outbox.toArray()).map((e) => [e.id, e]));
    expect(byId.a).toMatchObject({ status: 'pending', attempts: 1 });
    expect(byId.b).toMatchObject({ status: 'failed', attempts: MAX_REJECTED_ATTEMPTS });
    expect(byId.c).toMatchObject({ status: 'pending', attempts: 0 });
  });
});
