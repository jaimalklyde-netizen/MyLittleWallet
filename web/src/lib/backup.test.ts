import { describe, expect, it } from 'vitest';
import { CATEGORIES, tx } from '../test/fixtures';
import { backupSheets, tableSheet, type BackupSource } from './backup';

const NOW = new Date('2026-12-05T10:30:00');

function source(overrides: Partial<BackupSource> = {}): BackupSource {
  return {
    profile: { id: 'me', accountEmail: 'awa@example.com', sessionToken: 'secret-token', paymentModes: [], typicalAmounts: {}, onboardingDone: true, createdAt: '2026-01-01T00:00:00.000Z' },
    transactions: [],
    categories: CATEGORIES as unknown as Record<string, unknown>[],
    budgets: [],
    budgetAlerts: [],
    alertStates: [],
    lexicon: [],
    assistantMessages: [],
    mashiaProducts: [],
    mashiaSales: [],
    mashiaPurchases: [],
    mashiaCharges: [],
    mashiaWithdrawals: [],
    ...overrides,
  };
}

describe('sauvegarde Excel', () => {
  it('garde les mouvements supprimés, marqués, avec le nom de leur catégorie', () => {
    const food = CATEGORIES.find((c) => c.name === 'Nourriture')?.id;
    const deleted = { ...tx({ id: 'a', type: 'depense', amount: 25000, motif: 'riz', date: '2026-12-02', categoryId: food }), deletedAt: '2026-12-03T00:00:00.000Z' };
    const sheet = backupSheets(source({ transactions: [deleted] as unknown as Record<string, unknown>[] }), NOW).find((s) => s.name === 'Mouvements');
    expect(sheet).toBeDefined();
    const header = sheet?.rows[0] ?? [];
    const row = sheet?.rows[1] ?? [];
    expect(header).toContain('Supprimé le');
    expect(row[header.indexOf('Catégorie')]).toBe('Nourriture');
    expect(row[header.indexOf('Montant (GNF)')]).toBe(25000);
    expect(row[header.indexOf('Supprimé le')]).toBe('2026-12-03T00:00:00.000Z');
  });

  it("n'écrit jamais le jeton de session dans les réglages", () => {
    const settings = backupSheets(source(), NOW).find((s) => s.name === 'Réglages');
    const text = JSON.stringify(settings?.rows);
    expect(text).not.toContain('secret-token');
    expect(text).toContain('awa@example.com');
  });

  it('produit les feuilles attendues, dans l’ordre', () => {
    expect(backupSheets(source(), NOW).map((s) => s.name)).toEqual([
      'Lisez-moi',
      'Mouvements',
      'Catégories',
      'Budgets',
      'Alertes budget',
      'États alertes',
      'Mots appris',
      'Assistant',
      'Mashia produits',
      'Mashia ventes',
      'Mashia achats',
      'Mashia charges',
      'Mashia prélèvements',
      'Réglages',
    ]);
  });

  it('indique un tableau vide au lieu d’une feuille blanche', () => {
    expect(tableSheet('Vide', []).rows).toEqual([['Aucune donnée']]);
  });

  it('met les colonnes demandées en premier et exporte les objets en JSON', () => {
    const sheet = tableSheet('T', [{ z: 1, a: { b: 2 }, id: 'x' }], ['id']);
    expect(sheet.rows[0][0]).toBe('Identifiant');
    expect(sheet.rows[1][sheet.rows[0].indexOf('a')]).toBe('{"b":2}');
  });
});
