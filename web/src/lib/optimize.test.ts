import { describe, expect, it } from 'vitest';
import { formatGNF } from '../format';
import { CATEGORIES, tx } from '../test/fixtures';
import { GLOBAL_BUDGET_ID } from './budgets';
import { previousMonth, recommendations } from './optimize';

const MONTH = '2026-11';

function run(transactions: ReturnType<typeof tx>[], budgets: { id: string; categoryId?: string; amount: number }[] = []) {
  return recommendations({ transactions, categories: CATEGORIES, budgets, month: MONTH });
}

describe('previousMonth', () => {
  it('revient en arrière, y compris au changement d’année', () => {
    expect(previousMonth('2026-11')).toBe('2026-10');
    expect(previousMonth('2026-01')).toBe('2025-12');
  });
});

describe('recommendations', () => {
  it('signale un budget mensuel dépassé avec le montant à réduire', () => {
    const recs = run(
      [tx({ type: 'depense', amount: 550_000, motif: 'achats', date: '2026-11-05', categoryId: 'cat-nourriture' })],
      [{ id: GLOBAL_BUDGET_ID, amount: 500_000 }],
    );
    const rec = recs.find((r) => r.id === `budget-${GLOBAL_BUDGET_ID}`);
    expect(rec?.saving).toBe(50_000);
    expect(rec?.fact).toContain(formatGNF(550_000));
    expect(rec?.action).toContain(formatGNF(50_000));
  });

  it('signale une catégorie dont le budget est dépassé', () => {
    const recs = run(
      [tx({ type: 'depense', amount: 30_000, motif: 'riz', date: '2026-11-05', categoryId: 'cat-nourriture' })],
      [{ id: 'cat:cat-nourriture', categoryId: 'cat-nourriture', amount: 20_000 }],
    );
    expect(recs.find((r) => r.id === 'budget-cat:cat-nourriture')?.saving).toBe(10_000);
  });

  it('signale une hausse d’au moins 20 % par rapport au mois précédent', () => {
    const recs = run([
      tx({ type: 'depense', amount: 100_000, motif: 'taxi', date: '2026-10-10', categoryId: 'cat-transport' }),
      tx({ type: 'depense', amount: 120_000, motif: 'taxi', date: '2026-11-10', categoryId: 'cat-transport' }),
    ]);
    const rec = recs.find((r) => r.id === 'hausse-cat-transport');
    expect(rec?.saving).toBe(20_000);
    expect(rec?.fact).toContain('progresse de 20 %');
  });

  it('ne signale pas une hausse de 10 %', () => {
    const recs = run([
      tx({ type: 'depense', amount: 100_000, motif: 'taxi', date: '2026-10-10', categoryId: 'cat-transport' }),
      tx({ type: 'depense', amount: 110_000, motif: 'taxi', date: '2026-11-10', categoryId: 'cat-transport' }),
    ]);
    expect(recs.some((r) => r.id === 'hausse-cat-transport')).toBe(false);
  });

  it('signale une dépense supérieure à trois fois la médiane de sa catégorie', () => {
    const history = [10_000, 10_000, 10_000].map((amount, i) =>
      tx({ type: 'depense', amount, motif: `riz ${i}`, date: '2026-10-0' + (i + 1), categoryId: 'cat-nourriture' }),
    );
    const recs = run([...history, tx({ id: 'big', type: 'depense', amount: 40_000, motif: 'fête', date: '2026-11-02', categoryId: 'cat-nourriture' })]);
    const rec = recs.find((r) => r.id === 'anomalie-big');
    expect(rec?.saving).toBe(30_000);
    expect(rec?.fact).toContain('4,0 fois');
  });

  it('ne signale pas une dépense à exactement trois fois la médiane', () => {
    const history = [10_000, 10_000, 10_000].map((amount, i) =>
      tx({ type: 'depense', amount, motif: `riz ${i}`, date: '2026-10-0' + (i + 1), categoryId: 'cat-nourriture' }),
    );
    const recs = run([...history, tx({ id: 'edge', type: 'depense', amount: 30_000, motif: 'fête', date: '2026-11-02', categoryId: 'cat-nourriture' })]);
    expect(recs.some((r) => r.id === 'anomalie-edge')).toBe(false);
  });

  it('signale un motif répété plus de dix fois, avec économie de moitié', () => {
    const items = Array.from({ length: 11 }, (_, i) =>
      tx({ type: 'depense', amount: 2_000, motif: 'Café', date: `2026-11-${String(i + 1).padStart(2, '0')}`, categoryId: 'cat-plaisir' }),
    );
    const rec = run(items).find((r) => r.id === 'repete-cafe');
    expect(rec?.saving).toBe(11_000);
    expect(rec?.fact).toContain('11 fois');
  });

  it('ne signale pas un motif répété exactement dix fois', () => {
    const items = Array.from({ length: 10 }, (_, i) =>
      tx({ type: 'depense', amount: 2_000, motif: 'café', date: `2026-11-${String(i + 1).padStart(2, '0')}`, categoryId: 'cat-plaisir' }),
    );
    expect(run(items).some((r) => r.id.startsWith('repete-'))).toBe(false);
  });

  it('trie les recommandations par économie décroissante et ne produit rien sans données', () => {
    expect(run([])).toEqual([]);
    const recs = run(
      [tx({ type: 'depense', amount: 600_000, motif: 'x', date: '2026-11-05', categoryId: 'cat-loyer' })],
      [{ id: GLOBAL_BUDGET_ID, amount: 500_000 }],
    );
    const savings = recs.map((r) => r.saving);
    expect(savings).toEqual([...savings].sort((a, b) => b - a));
  });
});
