import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { createTransaction, learnFromChoice, restoreTransaction, softDeleteTransaction, updateTransaction } from './transactions';
import { localDate } from '../format';

beforeEach(async () => {
  await db.transactions.clear();
  await db.lexicon.clear();
  await db.outbox.clear();
});

describe('écritures locales', () => {
  it('crée une transaction arrondie et l’inscrit dans la file d’envoi', async () => {
    const id = await createTransaction({ type: 'depense', amount: 25000.4, motif: ' riz ', categoryId: 'cat-nourriture', date: localDate() });
    const saved = await db.transactions.get(id);
    expect(saved?.amount).toBe(25000);
    expect(saved?.motif).toBe('riz');
    expect(saved?.syncStatus).toBe('pending');

    const events = await db.outbox.toArray();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ entity: 'transaction', operation: 'create', status: 'pending' });
    expect(events[0].payload).toMatchObject({ id, amount: 25000, motif: 'riz' });
  });

  it('modifie sans effacer le montant quand il n’est pas fourni', async () => {
    const id = await createTransaction({ type: 'depense', amount: 15000, motif: 'essence', categoryId: 'cat-essence', date: '2026-12-01' });
    await updateTransaction(id, { motif: 'plein moto' });
    const saved = await db.transactions.get(id);
    expect(saved?.amount).toBe(15000);
    expect(saved?.motif).toBe('plein moto');
  });

  it('supprime logiquement puis restaure', async () => {
    const id = await createTransaction({ type: 'depense', amount: 5000, motif: 'pain', categoryId: 'cat-nourriture', date: '2026-12-01' });
    await softDeleteTransaction(id);
    expect((await db.transactions.get(id))?.deletedAt).toBeDefined();
    await restoreTransaction(id);
    expect((await db.transactions.get(id))?.deletedAt).toBeUndefined();
  });

  it('compte une correction pour trois usages', async () => {
    await learnFromChoice('taxi', 'cat-plaisir', 'cat-transport');
    const entry = await db.lexicon.get('taxi');
    expect(entry).toEqual({ key: 'taxi', categoryId: 'cat-plaisir', uses: 3, corrections: 1, updatedAt: expect.any(String) });
    expect((await db.outbox.toArray()).map((event) => event.entity)).toEqual(['record']);
  });
});
