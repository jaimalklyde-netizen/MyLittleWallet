import { describe, expect, it } from 'vitest';
import { conversionNote, convertForeign, isConversionOnly } from './currency';

describe('convertForeign', () => {
  it('convertit « $1000 » en GNF avant la suite de la phrase', () => {
    const found = convertForeign("j'ai investi $1000 dans des actions");
    expect(found?.conversion).toEqual({ amount: 1000, currency: 'USD', gnf: 8_600_000, rate: 8_600 });
    expect(found?.text).toBe("j'ai investi  8600000  dans des actions");
  });

  it('reconnaît « 1 000 dollars » et « 500 euros »', () => {
    expect(convertForeign('investis 1 000 dollars')?.conversion.gnf).toBe(8_600_000);
    expect(convertForeign('paye 500 euros')?.conversion).toMatchObject({ currency: 'EUR', gnf: 5_000_000 });
  });

  it('ne touche pas une phrase sans devise', () => {
    expect(convertForeign('ajoute 25 000 pour le riz')).toBeUndefined();
  });

  it('ignore une devise sans montant', () => {
    expect(convertForeign('le dollar monte')).toBeUndefined();
  });
});

describe('isConversionOnly', () => {
  it('vaut pour une question de conversion', () => {
    expect(isConversionOnly('combien fait 1000 dollars en GNF')).toBe(true);
    expect(isConversionOnly('convertis 50 euros')).toBe(true);
  });

  it("ne vaut pas quand la phrase enregistre aussi une opération", () => {
    expect(isConversionOnly("j'ai investi 1000 dollars, convertis en francs guinéens")).toBe(false);
  });
});

describe('conversionNote', () => {
  it('affiche le montant d’origine, l’équivalent et le taux', () => {
    const note = conversionNote({ amount: 1000, currency: 'USD', gnf: 8_600_000, rate: 8_600 });
    expect(note).toBe('💱 1 000 USD ≈ 8 600 000 GNF (taux indicatif : 1 USD = 8 600 GNF).');
  });
});
