import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { tx } from '../test/fixtures';
import { createBackup, parseBackup, restoreBackup } from './backup';

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  await db.profile.put({ id: 'me' } as never);
}, 30_000);

describe('sauvegarde', () => {
  it('restaure ce qui manque sans écraser une version plus récente', async () => {
    const old = tx({ id: 'a', type: 'depense', amount: 1000, motif: 'riz', date: '2026-12-01', updatedAt: '2026-12-01T00:00:00Z' });
    await db.transactions.put(old);
    const backup = parseBackup(JSON.stringify(await createBackup()));

    await db.transactions.clear();
    await db.transactions.put({ ...old, id: 'b' });
    await db.transactions.put({ ...old, amount: 2000, updatedAt: '2026-12-05T00:00:00Z' });

    const changed = await restoreBackup(backup);
    expect(changed).toBe(0);
    expect((await db.transactions.get('a'))?.amount).toBe(2000);
    expect(await db.transactions.get('b')).toBeDefined();

    await db.transactions.delete('a');
    expect(await restoreBackup(backup)).toBe(1);
    expect((await db.transactions.get('a'))?.amount).toBe(1000);
  }, 30_000);

  it('refuse un fichier étranger', () => {
    expect(() => parseBackup('{"x":1}')).toThrow(/pas une sauvegarde/);
    expect(() => parseBackup('pas du json')).toThrow();
  });
});
