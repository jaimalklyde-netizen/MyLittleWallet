import { describe, expect, it } from 'vitest';
import { tx } from '../test/fixtures';
import {
  cumulativeBalance,
  expensesBetween,
  expensesInRange,
  inRange,
  monthRangeStart,
  savingsRate,
  spendingByWeekday,
  topMotifs,
  weekStart,
} from './analysis';

const TODAY = '2026-12-02';

describe('inRange', () => {
  it('30 jours : inclut 29 jours en arrière, exclut 30', () => {
    expect(inRange('2026-11-03', 'd30', TODAY)).toBe(true);
    expect(inRange('2026-11-02', 'd30', TODAY)).toBe(false);
  });

  it('90 jours : inclut 89 jours en arrière, exclut 90', () => {
    expect(inRange('2026-09-04', 'd90', TODAY)).toBe(true);
    expect(inRange('2026-09-03', 'd90', TODAY)).toBe(false);
  });

  it('exclut les dates futures', () => {
    expect(inRange('2026-12-03', 'd30', TODAY)).toBe(false);
  });

  it('12 mois : commence au 1er janvier pour décembre', () => {
    expect(monthRangeStart(TODAY)).toBe('2026-01-01');
    expect(inRange('2025-12-31', 'm12', TODAY)).toBe(false);
    expect(inRange('2026-01-01', 'm12', TODAY)).toBe(true);
  });
});

describe('weekStart', () => {
  it('revient au lundi de la semaine, dimanche compris', () => {
    expect(weekStart('2026-12-02')).toBe('2026-11-30'); // mercredi
    expect(weekStart('2026-11-30')).toBe('2026-11-30'); // lundi
    expect(weekStart('2026-12-06')).toBe('2026-11-30'); // dimanche
  });
});

describe('expensesInRange', () => {
  it('garde seulement les dépenses personnelles non supprimées de la période', () => {
    const items = [
      tx({ type: 'depense', amount: 1_000, motif: 'a', date: '2026-11-20' }),
      tx({ type: 'entree', amount: 1_000, motif: 'b', date: '2026-11-20' }),
      tx({ type: 'depense', amount: 1_000, motif: 'c', date: '2026-11-20', space: 'mashia' }),
      tx({ type: 'depense', amount: 1_000, motif: 'd', date: '2026-11-20', deletedAt: '2026-11-21T00:00:00.000Z' }),
      tx({ type: 'depense', amount: 1_000, motif: 'e', date: '2026-06-01' }),
    ];
    expect(expensesInRange(items, 'd30', TODAY).map((t) => t.motif)).toEqual(['a']);
  });
});

describe('expensesBetween', () => {
  it('additionne les dépenses bornes incluses', () => {
    const items = [
      tx({ type: 'depense', amount: 1_000, motif: 'a', date: '2026-11-30' }),
      tx({ type: 'depense', amount: 2_000, motif: 'b', date: '2026-12-02' }),
      tx({ type: 'depense', amount: 4_000, motif: 'c', date: '2026-12-03' }),
      tx({ type: 'entree', amount: 8_000, motif: 'd', date: '2026-12-01' }),
    ];
    expect(expensesBetween(items, '2026-11-30', '2026-12-02')).toBe(3_000);
  });
});

describe('spendingByWeekday', () => {
  it('répartit les dépenses du mois par jour de la semaine, lundi en premier', () => {
    const items = [
      tx({ type: 'depense', amount: 1_000, motif: 'lundi', date: '2026-11-30' }),
      tx({ type: 'depense', amount: 2_000, motif: 'autre lundi', date: '2026-11-02' }),
      tx({ type: 'depense', amount: 5_000, motif: 'dimanche', date: '2026-11-29' }),
    ];
    const totals = spendingByWeekday(items, '2026-11');
    expect(totals).toEqual([3_000, 0, 0, 0, 0, 0, 5_000]);
  });
});

describe('cumulativeBalance', () => {
  it('cumule entrées moins dépenses jour après jour', () => {
    const items = [
      tx({ type: 'entree', amount: 100_000, motif: 'salaire', date: '2026-11-01' }),
      tx({ type: 'depense', amount: 30_000, motif: 'loyer', date: '2026-11-03' }),
      tx({ type: 'depense', amount: 5_000, motif: 'riz', date: '2026-11-03' }),
    ];
    expect(cumulativeBalance(items, '2026-11', 4)).toEqual([100_000, 100_000, 65_000, 65_000]);
  });
});

describe('savingsRate', () => {
  it('donne la part des entrées non dépensées', () => {
    expect(savingsRate(500_000, 400_000)).toBeCloseTo(0.2);
  });

  it('ne calcule rien sans entrée', () => {
    expect(savingsRate(0, 10_000)).toBeNull();
  });
});

describe('topMotifs', () => {
  it('regroupe les motifs normalisés identiques et les fautes d’une lettre sur les mots longs', () => {
    const items = [
      tx({ type: 'depense', amount: 10_000, motif: 'Transport', date: '2026-11-20' }),
      tx({ type: 'depense', amount: 5_000, motif: 'transpôrt', date: '2026-11-21' }),
      tx({ type: 'depense', amount: 6_000, motif: 'transpot', date: '2026-11-22' }),
      tx({ type: 'depense', amount: 4_000, motif: 'riz', date: '2026-11-22' }),
      tx({ type: 'depense', amount: 2_000, motif: 'riz', date: '2026-11-23' }),
    ];
    const top = topMotifs(items, 10);
    expect(top.map((m) => [m.key, m.amount, m.count])).toEqual([
      ['transport', 21_000, 3],
      ['riz', 6_000, 2],
    ]);
    expect(top[0].share + top[1].share).toBeCloseTo(1);
  });

  it('ne regroupe pas les mots courts (taxi et taxl restent séparés)', () => {
    const items = [
      tx({ type: 'depense', amount: 1_000, motif: 'taxi', date: '2026-11-20' }),
      tx({ type: 'depense', amount: 1_000, motif: 'taxl', date: '2026-11-20' }),
    ];
    expect(topMotifs(items, 10)).toHaveLength(2);
  });

  it('respecte la limite et trie du plus gros au plus petit', () => {
    const items = [
      tx({ type: 'depense', amount: 1_000, motif: 'a', date: '2026-11-20' }),
      tx({ type: 'depense', amount: 3_000, motif: 'bbbb', date: '2026-11-20' }),
      tx({ type: 'depense', amount: 2_000, motif: 'cccc', date: '2026-11-20' }),
    ];
    expect(topMotifs(items, 2).map((m) => m.label)).toEqual(['bbbb', 'cccc']);
  });
});
