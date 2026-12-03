import { describe, expect, it } from 'vitest';
import { currentMonth, formatGNF, localDate } from './format';

describe('formatGNF', () => {
  it('groupe les milliers avec une espace insécable et ajoute GNF', () => {
    expect(formatGNF(25000)).toBe('25 000 GNF');
    expect(formatGNF(1500000)).toBe('1 500 000 GNF');
    expect(formatGNF(0)).toBe('0 GNF');
  });

  it('affiche le signe moins typographique pour un solde négatif', () => {
    expect(formatGNF(-1200)).toBe('−1 200 GNF');
  });
});

describe('dates locales', () => {
  it('produit AAAA-MM-JJ et AAAA-MM', () => {
    const d = new Date(2026, 11, 2, 23, 30);
    expect(localDate(d)).toBe('2026-12-02');
    expect(currentMonth(d)).toBe('2026-12');
  });
});
