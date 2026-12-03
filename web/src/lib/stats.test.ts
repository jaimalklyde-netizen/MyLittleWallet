import { describe, expect, it } from 'vitest';
import { daysBetween, median, spendingByCategory, spendingByDay } from './stats';
import { CATEGORIES, tx } from '../test/fixtures';

describe('median', () => {
  it('prend la valeur centrale ou la moyenne des deux centrales', () => {
    expect(median([])).toBe(0);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });
});

describe('daysBetween', () => {
  it('renvoie la différence en jours, positive si la première date est antérieure', () => {
    expect(daysBetween('2026-11-30', '2026-12-02')).toBe(2);
    expect(daysBetween('2026-12-02', '2026-11-30')).toBe(-2);
  });
});

describe('spendingByCategory', () => {
  it('classe les dépenses du plus gros au plus petit poste, sans compter les entrées', () => {
    const items = [
      tx({ type: 'depense', amount: 30000, motif: 'essence', date: '2026-12-01', categoryId: 'cat-essence' }),
      tx({ type: 'depense', amount: 70000, motif: 'loyer', date: '2026-12-01', categoryId: 'cat-loyer' }),
      tx({ type: 'entree', amount: 500000, motif: 'salaire', date: '2026-12-01', categoryId: 'cat-salaire' }),
    ];
    const shares = spendingByCategory(items, CATEGORIES);
    expect(shares.map((s) => s.name)).toEqual(['Loyer', 'Essence']);
    expect(shares[0].share).toBeCloseTo(0.7);
  });
});

describe('spendingByDay', () => {
  it('répartit les dépenses sur chaque jour du mois, sans compter les entrées', () => {
    const items = [
      tx({ type: 'depense', amount: 1000, motif: 'a', date: '2026-02-03' }),
      tx({ type: 'depense', amount: 500, motif: 'b', date: '2026-02-03' }),
      tx({ type: 'entree', amount: 9999, motif: 'c', date: '2026-02-05' }),
    ];
    const perDay = spendingByDay(items, '2026-02');
    expect(perDay).toHaveLength(28);
    expect(perDay[2]).toBe(1500);
    expect(perDay[4]).toBe(0);
  });
});
