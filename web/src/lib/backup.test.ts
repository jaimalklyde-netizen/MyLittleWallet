// @vitest-environment node
// Node : le Blob de happy-dom ne survit pas à la copie faite par IndexedDB.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { seedDefaults } from '../seed';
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

  it('garde les réglages, les opérations récurrentes, les catégories renommées et les photos, jamais la session', async () => {
    const recurring = { id: 'r1', motif: 'loyer', amount: 500000, active: true };
    await seedDefaults();
    await db.categories.update('cat-loyer', { name: 'Maison' });
    await db.profile.put({ id: 'me', sessionToken: 'secret', alertPercent: 80, paymentModes: ['Carte'], typicalAmounts: {}, finance: { recurring: [recurring] } } as never);
    await db.receipts.put({ id: 'a', createdAt: '2026-12-01T00:00:00Z', blob: new Blob([new Uint8Array([1, 2, 250])], { type: 'image/jpeg' }) });
    const text = JSON.stringify(await createBackup());
    expect(text).not.toContain('secret');

    // Nouveau téléphone : catégories de départ, une opération récurrente et un seuil déjà choisis.
    await Promise.all(db.tables.map((table) => table.clear()));
    await seedDefaults();
    await db.profile.put({ id: 'me', alertPercent: 50, paymentModes: ['Espèces'], typicalAmounts: {}, finance: { recurring: [{ ...recurring, id: 'r2' }] } } as never);
    await restoreBackup(parseBackup(text));

    const profile = await db.profile.get('me');
    expect(profile?.finance?.recurring?.map((r) => r.id)).toEqual(['r2', 'r1']);
    expect(profile?.finance?.recurring?.map((r) => r.active)).toEqual([true, false]); // peut-être supprimée ici : en pause
    expect(profile?.alertPercent).toBe(50);
    expect(profile?.paymentModes).toEqual(['Espèces', 'Carte']);
    expect((await db.categories.get('cat-loyer'))?.name).toBe('Maison');
    const photo = (await db.receipts.get('a'))!.blob;
    expect(photo.type).toBe('image/jpeg');
    expect([...new Uint8Array(await photo.arrayBuffer())]).toEqual([1, 2, 250]);
    expect(await restoreBackup(parseBackup(text))).toBe(0);
  }, 30_000);

  it('refuse un fichier étranger', () => {
    expect(() => parseBackup('{"x":1}')).toThrow(/pas une sauvegarde/);
    expect(() => parseBackup('pas du json')).toThrow();
  });
});
