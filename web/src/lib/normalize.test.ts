import { describe, expect, it } from 'vitest';
import { editDistance, normalizeMotif } from './normalize';

describe('normalizeMotif', () => {
  it('met en minuscules, retire accents et ponctuation, réduit les espaces', () => {
    expect(normalizeMotif('  Dîner,   chez  Mamadou !! ')).toBe('diner chez mamadou');
    expect(normalizeMotif('Électricité')).toBe('electricite');
  });
});

describe('editDistance', () => {
  it('compte les substitutions, insertions et suppressions', () => {
    expect(editDistance('carburant', 'carburant')).toBe(0);
    expect(editDistance('carburan', 'carburant')).toBe(1);
    expect(editDistance('carbu', 'carburant')).toBe(4);
  });
});
