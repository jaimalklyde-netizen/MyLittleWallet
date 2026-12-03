import { describe, expect, it } from 'vitest';
import { suggestCategories, type SuggestContext } from './suggest';
import { CATEGORIES, tx } from '../test/fixtures';

const TODAY = '2026-12-02';

function context(overrides: Partial<SuggestContext> = {}): SuggestContext {
  return {
    categories: CATEGORIES,
    transactions: [],
    personalLexicon: [],
    typicalAmounts: {},
    today: TODAY,
    ...overrides,
  };
}

describe('suggestCategories', () => {
  it('trouve la catégorie par le lexique de départ, sans pré-sélection si la confiance est faible', () => {
    const s = suggestCategories('riz', 25000, 'depense', context());
    expect(s.items[0]).toBe('cat-nourriture');
    expect(s.preselect).toBeUndefined();
  });

  it('propose trois catégories au plus, sans pré-sélection pour un motif vide', () => {
    const s = suggestCategories('', 25000, 'depense', context());
    expect(s.items).toHaveLength(3);
    expect(s.preselect).toBeUndefined();
  });

  it('pré-sélectionne Essence quand le montant est proche de la médiane historique', () => {
    const history = ['2026-11-21', '2026-11-22', '2026-11-23'].map((date) =>
      tx({ type: 'depense', amount: 50000, motif: 'plein', date, categoryId: 'cat-essence' }),
    );
    const s = suggestCategories('plein', 50000, 'depense', context({ transactions: history }));
    expect(s.preselect).toBe('cat-essence');
  });

  it('ignore la médiane quand le montant s’en écarte de plus d’un facteur 2', () => {
    const s = suggestCategories('xyz', 500, 'depense', context({ typicalAmounts: { 'cat-loyer': 1000000 } }));
    expect(s.preselect).toBeUndefined();
    expect(s.scores.get('cat-loyer')).toBe(0);
  });

  it('utilise la médiane de l’onboarding quand l’historique est insuffisant', () => {
    const s = suggestCategories('plein', 50000, 'depense', context({ typicalAmounts: { 'cat-essence': 50000 } }));
    expect(s.preselect).toBe('cat-essence');
  });

  it('départage « restaurant » (Nourriture ou Plaisir) par le montant habituel', () => {
    const history = ['2026-11-21', '2026-11-22', '2026-11-23'].map((date) =>
      tx({ type: 'depense', amount: 200000, motif: 'sortie', date, categoryId: 'cat-plaisir' }),
    );
    const s = suggestCategories('restaurant', 200000, 'depense', context({ transactions: history }));
    expect(s.items[0]).toBe('cat-plaisir');
  });

  it('suit le choix appris de l’utilisateur pour un même motif', () => {
    const before = suggestCategories('taxi', 2000, 'depense', context());
    expect(before.items[0]).toBe('cat-transport');
    const after = suggestCategories(
      'taxi',
      2000,
      'depense',
      context({ personalLexicon: [{ key: 'taxi', categoryId: 'cat-plaisir', uses: 3, corrections: 1 }] }),
    );
    expect(after.items[0]).toBe('cat-plaisir');
  });

  it('ne propose que les catégories du bon sens', () => {
    const s = suggestCategories('salaire', 100000, 'depense', context());
    expect(s.items).not.toContain('cat-salaire');
  });
});
