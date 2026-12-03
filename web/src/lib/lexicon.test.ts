import { describe, expect, it } from 'vitest';
import { lexiconScores } from './lexicon';

describe('lexiconScores', () => {
  it('donne 1 pour un mot exact du lexique', () => {
    expect(lexiconScores('riz').get('cat-nourriture')).toBe(1);
    expect(lexiconScores('taxi').get('cat-transport')).toBe(1);
  });

  it('tolère une faute de frappe sur les mots de plus de 4 lettres (0,8)', () => {
    expect(lexiconScores('carburan').get('cat-essence')).toBe(0.8);
  });

  it('ne tolère pas la faute sur les mots courts', () => {
    expect(lexiconScores('bux').get('cat-transport')).toBeUndefined();
  });

  it('renvoie un score pour chaque catégorie qui partage le mot', () => {
    const scores = lexiconScores('restaurant');
    expect(scores.get('cat-nourriture')).toBe(1);
    expect(scores.get('cat-plaisir')).toBe(1);
  });
});
