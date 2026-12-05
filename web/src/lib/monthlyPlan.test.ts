import { describe, expect, it } from 'vitest';
import { CATEGORIES, tx } from '../test/fixtures';
import { MAX_RATE, MIN_RATE, monthlyPlan } from './monthlyPlan';

const food = CATEGORIES.find((c) => c.name === 'Nourriture')?.id ?? 'cat-food';
const transport = CATEGORIES.find((c) => c.name === 'Transport')?.id ?? 'cat-transport';

function spend(id: string, amount: number, date: string, categoryId?: string) {
  return tx({ id, type: 'depense', amount, motif: 'achat', date, categoryId, space: 'personnel' });
}

describe('monthlyPlan', () => {
  it('ne propose rien sans dépense le mois précédent', () => {
    expect(monthlyPlan([spend('a', 5000, '2026-12-03', food)], CATEGORIES, '2026-12')).toBeUndefined();
  });

  it('fixe chaque taux entre 10 % et 50 % et calcule les objectifs en entiers', () => {
    const transactions = [
      spend('a', 300_000, '2026-11-05', food),
      spend('b', 100_000, '2026-11-09', transport),
      spend('c', 50_000, '2026-12-02', food),
    ];
    const plan = monthlyPlan(transactions, CATEGORIES, '2026-12');
    expect(plan).toBeDefined();
    if (!plan) return;
    expect(plan.baselineMonth).toBe('2026-11');
    expect(plan.baselineTotal).toBe(400_000);
    expect(plan.spentTotal).toBe(50_000);
    for (const line of plan.lines) {
      expect(line.rate).toBeGreaterThanOrEqual(MIN_RATE);
      expect(line.rate).toBeLessThanOrEqual(MAX_RATE);
      expect(Number.isInteger(line.target)).toBe(true);
      expect(line.saving).toBe(line.baseline - line.target);
    }
    // Le poste le plus lourd (Nourriture, 75 %) vise la plus forte baisse.
    expect(plan.lines[0].name).toBe('Nourriture');
    expect(plan.lines[0].rate).toBeGreaterThan(plan.lines[1].rate);
    expect(plan.reductionPercent).toBeGreaterThanOrEqual(10);
    expect(plan.reductionPercent).toBeLessThanOrEqual(50);
    expect(plan.savingTotal).toBe(plan.baselineTotal - plan.targetTotal);
  });

  it('ignore les dépenses supprimées, les entrées et les autres espaces', () => {
    const transactions = [
      spend('a', 100_000, '2026-11-05', food),
      { ...spend('b', 900_000, '2026-11-06', food), deletedAt: '2026-11-07T00:00:00.000Z' },
      tx({ id: 'c', type: 'entree', amount: 500_000, motif: 'salaire', date: '2026-11-01', space: 'personnel' }),
      tx({ id: 'd', type: 'depense', amount: 700_000, motif: 'achat', date: '2026-11-08', space: 'investissement' }),
    ];
    const plan = monthlyPlan(transactions, CATEGORIES, '2026-12');
    expect(plan?.baselineTotal).toBe(100_000);
  });
});
