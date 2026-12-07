import { describe, expect, it } from 'vitest';
import { tx } from '../test/fixtures';
import { parseAmount, parseDate, parseStatement, reconcile } from './statement';

describe('lecture du relevé', () => {
  it('lit les montants et dates usuels', () => {
    expect(parseAmount('1 234,50')).toBe(1235);
    expect(parseAmount('-25000')).toBe(-25000);
    expect(parseAmount('25.000 GNF')).toBe(25000);
    expect(parseAmount('1,234.5')).toBe(1235);
    expect(parseAmount('abc')).toBeNull();
    expect(parseDate('05/12/2026')).toBe('2026-12-05');
    expect(parseDate('2026-12-05 10:22')).toBe('2026-12-05');
  });

  it('lit un CSV avec montant signé', () => {
    const rows = parseStatement('Date;Libellé;Montant\n01/12/2026;Salaire;300 000\n02/12/2026;"Achat; riz";-25 000\n');
    expect(rows).toEqual([
      { date: '2026-12-01', amount: 300000, label: 'Salaire' },
      { date: '2026-12-02', amount: -25000, label: 'Achat; riz' },
    ]);
  });

  it('lit un CSV avec débit et crédit séparés', () => {
    const rows = parseStatement('Date,Description,Débit,Crédit\n2026-12-01,Dépôt,,50000\n2026-12-03,Retrait,20000,\n');
    expect(rows.map((r) => r.amount)).toEqual([50000, -20000]);
  });

  it('refuse un fichier sans colonnes utiles', () => {
    expect(() => parseStatement('a;b\n1;2')).toThrow(/Colonnes introuvables/);
  });
});

describe('rapprochement', () => {
  it('trouve les oublis des deux côtés', () => {
    const mode = 'Orange Money';
    const transactions = [
      tx({ id: 'a', type: 'entree', amount: 300000, motif: 'salaire', date: '2026-12-01', paymentMode: mode }),
      tx({ id: 'b', type: 'depense', amount: 10000, motif: 'taxi', date: '2026-12-02', paymentMode: mode }),
      tx({ id: 'c', type: 'depense', amount: 25000, motif: 'riz', date: '2026-12-03', paymentMode: 'Espèces' }),
    ];
    const result = reconcile(
      [
        { date: '2026-12-02', amount: 300000, label: 'Salaire' },
        { date: '2026-12-03', amount: -25000, label: 'Riz' },
      ],
      transactions,
      mode,
    );
    expect(result.matched).toBe(1);
    expect(result.missingInApp).toEqual([{ date: '2026-12-03', amount: -25000, label: 'Riz' }]);
    expect(result.missingInStatement.map((t) => t.id)).toEqual(['b']);
  });
});
