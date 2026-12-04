import { beforeEach, describe, expect, it } from 'vitest';
import { db, type Transaction } from '../../db';
import { enqueueLegacyTransactions } from './legacy';

const NOW = '2026-12-01T10:00:00.000Z';

function tx(id: string, syncStatus: Transaction['syncStatus']): Transaction {
  return {
    id,
    type: 'depense',
    amount: 1000,
    motif: 'riz',
    date: '2026-12-01',
    time: '10:00',
    space: 'personnel',
    createdAt: NOW,
    updatedAt: NOW,
    syncStatus,
    receiptSent: false,
  };
}

beforeEach(async () => {
  await Promise.all([db.transactions.clear(), db.outbox.clear(), db.profile.clear()]);
  await db.profile.put({ id: 'me', paymentModes: [], onboardingDone: true, typicalAmounts: {}, createdAt: NOW });
});

describe('reprise des mouvements d’avant la file d’envoi', () => {
  it('inscrit une seule fois les mouvements « local » et laisse les autres', async () => {
    await db.transactions.bulkAdd([tx('old-1', 'local'), tx('old-2', 'local'), tx('synced-1', 'synced')]);

    expect(await enqueueLegacyTransactions()).toBe(2);
    const events = await db.outbox.toArray();
    expect(events.map((e) => e.payload.id).sort()).toEqual(['old-1', 'old-2']);
    expect(events.every((e) => e.entity === 'transaction' && e.operation === 'create')).toBe(true);
    expect((await db.transactions.get('old-1'))?.syncStatus).toBe('pending');
    expect((await db.transactions.get('synced-1'))?.syncStatus).toBe('synced');

    // Relance : le drapeau empêche toute nouvelle inscription.
    await db.transactions.add(tx('late', 'local'));
    expect(await enqueueLegacyTransactions()).toBe(0);
    expect(await db.outbox.count()).toBe(2);
  });
});
