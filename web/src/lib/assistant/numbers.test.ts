import { describe, expect, it } from 'vitest';
import { findAmount, tokenize } from './numbers';

function amountOf(text: string): number | undefined {
  return findAmount(tokenize(text))?.value;
}

describe('montants en chiffres', () => {
  it('lit 25000, 25 000 et 25.000', () => {
    expect(amountOf('25000')).toBe(25000);
    expect(amountOf('25 000 pour le riz')).toBe(25000);
    expect(amountOf('25.000')).toBe(25000);
  });

  it('lit les raccourcis 25k et 25 mille', () => {
    expect(amountOf('25k')).toBe(25000);
    expect(amountOf('25 mille')).toBe(25000);
  });

  it('lit les groupes de milliers multiples', () => {
    expect(amountOf('1 500 000 GNF')).toBe(1500000);
  });
});

describe('montants en lettres', () => {
  it('lit vingt-cinq mille', () => {
    expect(amountOf('vingt-cinq mille')).toBe(25000);
  });

  it('lit cinq cent mille et cinq cents', () => {
    expect(amountOf('cinq cent mille')).toBe(500000);
    expect(amountOf('cinq cents')).toBe(500);
  });

  it('lit un million deux cent mille', () => {
    expect(amountOf('un million deux cent mille')).toBe(1200000);
  });

  it('lit mille cinq cents', () => {
    expect(amountOf('mille cinq cents')).toBe(1500);
  });

  it('lit les formes avec « et », soixante-dix et quatre-vingt-dix', () => {
    expect(amountOf('vingt et un')).toBe(21);
    expect(amountOf('soixante-dix')).toBe(70);
    expect(amountOf('quatre-vingt-dix')).toBe(90);
  });

  it('lit dix seul', () => {
    expect(amountOf('dix')).toBe(10);
  });
});

describe('absence de montant', () => {
  it('ne prend pas « un » d’un article pour un montant', () => {
    expect(amountOf('un taxi')).toBeUndefined();
    expect(amountOf('une dépense pour le riz')).toBeUndefined();
  });

  it('renvoie undefined sans nombre', () => {
    expect(amountOf('ouvre l’historique')).toBeUndefined();
  });
});
