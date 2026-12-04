import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, MyLittleWalletDB } from '../../db';
import { mergePull, type PullData } from './pullSync';
import type { RemoteRecord, RecordStore } from './records';

const T1 = '2026-12-01T10:00:00.000Z';
const T2 = '2026-12-02T10:00:00.000Z';
const T3 = '2026-12-03T10:00:00.000Z';

function pull(extra: Partial<PullData> = {}): PullData {
  return { transactions: [], budgets: [], mashia: [], profile: null, serverTime: T3, ...extra };
}

function record(store: RecordStore, id: string, updatedAt: string, payload: Record<string, unknown> = {}, deletedAt: string | null = null): RemoteRecord {
  return { store, id, updatedAt, deletedAt, payload };
}

beforeEach(async () => {
  await Promise.all([
    db.lexicon.clear(),
    db.budgets.clear(),
    db.budgetAlerts.clear(),
    db.alertStates.clear(),
    db.assistantMessages.clear(),
    db.outbox.clear(),
  ]);
});

describe('fusion : lexique', () => {
  it('applique la version distante la plus récente et ignore une version plus ancienne', async () => {
    await mergePull(pull({ records: [record('lexicon', 'riz', T2, { categoryId: 'cat-a', uses: 3, corrections: 0 })] }));
    expect((await db.lexicon.get('riz'))?.categoryId).toBe('cat-a');

    await mergePull(pull({ records: [record('lexicon', 'riz', T1, { categoryId: 'cat-b', uses: 9, corrections: 0 })] }));
    expect((await db.lexicon.get('riz'))?.categoryId).toBe('cat-a');

    await mergePull(pull({ records: [record('lexicon', 'riz', T3, { categoryId: 'cat-c', uses: 4, corrections: 1 })] }));
    expect(await db.lexicon.get('riz')).toMatchObject({ categoryId: 'cat-c', uses: 4, corrections: 1, updatedAt: T3 });
  });

  it('ne remplace pas une entrée qui attend son envoi', async () => {
    await db.outbox.add({
      id: 'evt-1',
      entity: 'record',
      operation: 'upsert',
      payload: { store: 'lexicon', id: 'riz' },
      createdAt: T1,
      attempts: 0,
      status: 'pending',
    });
    await mergePull(pull({ records: [record('lexicon', 'riz', T3, { categoryId: 'cat-c', uses: 4, corrections: 0 })] }));
    expect(await db.lexicon.get('riz')).toBeUndefined();
  });
});

describe('fusion : budgets', () => {
  it('ne supprime jamais un budget local parce qu’il manque sur le serveur', async () => {
    await db.budgets.put({ id: 'global', amount: 500000 });
    await mergePull(pull({ budgets: [] }));
    expect(await db.budgets.get('global')).toMatchObject({ amount: 500000 });
  });

  it('supprime un budget seulement si la marque de suppression est plus récente', async () => {
    await db.budgets.put({ id: 'cat-x', amount: 1, updatedAt: T2 });

    await mergePull(pull({ records: [record('budget', 'cat-x', T1, {}, T1)] }));
    expect(await db.budgets.get('cat-x')).toBeDefined();

    await mergePull(pull({ records: [record('budget', 'cat-x', T3, {}, T3)] }));
    expect(await db.budgets.get('cat-x')).toBeUndefined();
  });

  it('ajoute un budget distant sans en retirer d’autres', async () => {
    await db.budgets.put({ id: 'cat-local', amount: 7000 });
    await mergePull(pull({ records: [record('budget', 'global', T2, { categoryId: null, amount: 250000 })] }));
    expect(await db.budgets.get('global')).toMatchObject({ amount: 250000, updatedAt: T2 });
    expect(await db.budgets.get('cat-local')).toMatchObject({ amount: 7000 });
  });
});

describe('fusion : alertes et historique de l’assistant', () => {
  it('garde l’état d’un seuil et les alertes sans doublon', async () => {
    const alert = { id: 'a1', budgetId: 'global', month: '2026-12', threshold: 80, triggeredAt: T2, spent: 400, budget: 500, label: 'Budget mensuel' };
    await mergePull(pull({ records: [record('alertState', 'global:2026-12:80', T2, { above: true }), record('budgetAlert', 'a1', T2, alert)] }));
    await mergePull(pull({ records: [record('alertState', 'global:2026-12:80', T2, { above: true }), record('budgetAlert', 'a1', T2, alert)] }));
    expect(await db.alertStates.get('global:2026-12:80')).toMatchObject({ above: true });
    expect(await db.budgetAlerts.count()).toBe(1);
  });

  it('n’ajoute pas deux fois un message de l’assistant reçu deux fois', async () => {
    const message = record('assistantMessage', 'm1', T1, { uid: 'm1', conversation: 'c1', role: 'user', text: 'bonjour', createdAt: T1 });
    await mergePull(pull({ records: [message] }));
    await mergePull(pull({ records: [message] }));
    const rows = await db.assistantMessages.toArray();
    expect(rows.map((row) => row.uid)).toEqual(['m1']);
  });
});

describe('mise à niveau de la base locale v3 vers v4', () => {
  it('garde les messages existants et leur donne un identifiant stable', async () => {
    const name = 'test-upgrade-v4';
    await Dexie.delete(name);

    class V3 extends Dexie {
      constructor() {
        super(name);
        this.version(3).stores({ assistantMessages: '++seq, conversation, createdAt' });
      }
    }
    const old = new V3();
    await old.open();
    await old.table('assistantMessages').add({ conversation: 'c1', role: 'user', text: 'bonjour', createdAt: T1 });
    old.close();

    const upgraded = new MyLittleWalletDB(name);
    await upgraded.open();
    const rows = await upgraded.assistantMessages.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toBe('bonjour');
    expect(rows[0].uid).toMatch(/^[0-9a-f-]{36}$/);
    upgraded.close();
    await Dexie.delete(name);
  });
});
