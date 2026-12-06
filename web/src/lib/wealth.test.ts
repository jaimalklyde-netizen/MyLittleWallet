import { describe, expect, it } from 'vitest';
import { tx } from '../test/fixtures';
import { computeWealth, detectRecurring } from './wealth';

describe('computeWealth', () => {
  it('additionne épargne et placements, retire les dettes', () => {
    const wealth = computeWealth([
      tx({ type: 'entree', amount: 100_000, motif: 'versement', date: '2026-12-01', space: 'epargne' }),
      tx({ type: 'depense', amount: 30_000, motif: 'retrait', date: '2026-12-02', space: 'epargne' }),
      tx({ type: 'depense', amount: 50_000, motif: 'actions', date: '2026-12-02', space: 'investissement' }),
      tx({ type: 'entree', amount: 200_000, motif: 'prêt', date: '2026-12-02', space: 'dette' }),
      tx({ type: 'depense', amount: 50_000, motif: 'remboursement', date: '2026-12-03', space: 'dette' }),
      tx({ type: 'entree', amount: 999_999, motif: 'supprimé', date: '2026-12-03', space: 'epargne', deletedAt: 'x' }),
    ]);
    expect(wealth).toEqual({ savings: 70_000, investments: 50_000, debt: 150_000, net: -30_000 });
  });
});

describe('detectRecurring', () => {
  it('repère une dépense stable sur trois mois, ignore le reste', () => {
    const rows = ['2026-10-05', '2026-11-05', '2026-12-05'].map((date) =>
      tx({ type: 'depense', amount: 50_000, motif: 'Canal+', date, space: 'personnel' }),
    );
    rows.push(tx({ type: 'depense', amount: 5_000, motif: 'riz', date: '2026-12-01', space: 'personnel' }));
    const found = detectRecurring(rows);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ motif: 'Canal+', months: 3, typical: 50_000 });
  });

  it('écarte un motif dont le montant varie trop', () => {
    const rows = [10_000, 50_000, 90_000].map((amount, i) =>
      tx({ type: 'depense', amount, motif: 'marché', date: `2026-1${i}-01`, space: 'personnel' }),
    );
    expect(detectRecurring(rows)).toEqual([]);
  });
});
