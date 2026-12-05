import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../db';
import { CATEGORIES, tx } from '../../test/fixtures';
import { queueEverything, uploadOnce } from './fullUpload';

const NOW = new Date('2026-12-05T10:00:00.000Z');

beforeEach(async () => {
  await db.outbox.clear();
  await db.transactions.clear();
  await db.budgets.clear();
  await db.mashiaProducts.clear();
  await db.lexicon.clear();
  await db.profile.clear();
  await db.profile.put({ id: 'me', paymentModes: [], typicalAmounts: {}, onboardingDone: true, createdAt: NOW.toISOString(), sessionToken: 't' });
});

describe('envoi complet', () => {
  it('met dans la file tout ce que l’appareil garde, même déjà synchronisé', async () => {
    await db.transactions.put({ ...tx({ id: 'a', type: 'depense', amount: 5000, motif: 'riz', date: '2026-12-02' }), syncStatus: 'synced' });
    await db.budgets.put({ id: 'b1', amount: 100000 });
    await db.lexicon.put({ key: 'riz', categoryId: CATEGORIES[0].id, uses: 3, corrections: 0 });
    await db.mashiaProducts.put({ id: 'p1', name: 'Savon', usualPrice: 1000, unitCost: 600, active: true, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() });

    const queued = await queueEverything(NOW);
    expect(queued).toBe(4);
    const entities = (await db.outbox.toArray()).map((event) => event.entity).sort();
    expect(entities).toEqual(['mashia', 'record', 'record', 'transaction']);
  });

  it('ne refait l’envoi complet qu’une seule fois par appareil', async () => {
    await db.transactions.put({ ...tx({ id: 'a', type: 'depense', amount: 5000, motif: 'riz', date: '2026-12-02' }), syncStatus: 'synced' });
    await uploadOnce();
    await uploadOnce();
    expect(await db.outbox.count()).toBe(1);
    expect((await db.profile.get('me'))?.fullUploadDone).toBe(true);
  });
});
