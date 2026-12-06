import { describe, expect, it } from 'vitest';
import { tx } from '../../test/fixtures';
import { friendlyNote, salaryBadge, tipAfterExpense, tipAfterMonth } from './tips';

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

describe('pastille et messages chaleureux', () => {
  it('affiche la pastille pour un motif salaire, quelle que soit la casse ou l’accent', () => {
    expect(salaryBadge('Salaire')).toBe('💰 Salaire');
    expect(salaryBadge('SALAIRE de décembre')).toBe('💰 Salaire');
    expect(salaryBadge('riz')).toBeUndefined();
  });

  it('ne parle que de temps en temps', () => {
    const expense = { type: 'depense' as const, motif: 'riz', space: 'personnel' };
    expect(friendlyNote(expense, 0.9)).toBeUndefined();
    expect(friendlyNote(expense, 0.1)).toMatch(/^🫶/);
  });

  it('encourage les entrées et félicite un salaire', () => {
    expect(friendlyNote({ type: 'entree', motif: 'vente', space: 'personnel' }, 0.1)).toMatch(/^👏/);
    expect(friendlyNote({ type: 'entree', motif: 'salaire', space: 'personnel' }, 0.1)).toMatch(/^🎉/);
  });
});
