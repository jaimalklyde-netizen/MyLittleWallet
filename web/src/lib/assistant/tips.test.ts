import { describe, expect, it } from 'vitest';
import { tx } from '../../test/fixtures';
import { tipAfterExpense, tipAfterMonth } from './tips';

describe('tipAfterExpense', () => {
  const peers = [1000, 1200, 1100, 900].map((amount, i) => tx({ id: `p${i}`, amount, motif: 'riz', date: '2026-12-01', categoryId: 'cat-food', space: 'personnel', type: 'depense' }));

  it('ne dit rien sans assez d’achats comparables', () => {
    expect(tipAfterExpense('cat-food', 9000, peers.slice(0, 2))).toBeUndefined();
  });

  it('ne dit rien pour une dépense dans les habitudes', () => {
    expect(tipAfterExpense('cat-food', 1500, peers)).toBeUndefined();
  });

  it('signale une dépense trois fois plus élevée que la médiane', () => {
    const tip = tipAfterExpense('cat-food', 5000, peers);
    expect(tip).toContain('fois ta dépense habituelle');
  });
});

describe('tipAfterMonth', () => {
  it('reste silencieux tant que les dépenses restent sous 80 % des entrées', () => {
    expect(tipAfterMonth(500, 1000)).toBeUndefined();
    expect(tipAfterMonth(100, 0)).toBeUndefined();
  });

  it('donne une astuce quand 80 % des entrées sont dépensées', () => {
    expect(tipAfterMonth(850, 1000)).toContain('85 %');
  });
});
