import { describe, expect, it } from 'vitest';
import type { Transaction } from '../db';
import { displayPrice, priceAdvice } from './unitPrice';

function tx(id: string, amount: number, quantity: number | undefined, unit: 'unite' | 'g' | undefined, motif = 'Riz'): Transaction {
  return {
    id,
    type: 'depense',
    amount,
    motif,
    date: '2026-12-01',
    time: '10:00',
    space: 'personnel',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    syncStatus: 'local',
    receiptSent: false,
    quantity,
    unit,
  };
}

describe('priceAdvice', () => {
  const history = [tx('a', 10_000, 1000, 'g'), tx('b', 12_000, 1000, 'g'), tx('c', 11_000, 1000, 'g')];

  it('demande la quantité quand elle manque sur une dépense', () => {
    const advice = priceAdvice({ id: 'n', type: 'depense', amount: 5000, motif: 'Riz' }, history);
    expect(advice?.kind).toBe('missing-quantity');
  });

  it('chiffre une économie quand le prix dépasse de plus de 10 % la médiane', () => {
    // 2 000 g à 30 000 GNF (15 GNF le gramme) ; achats comparables à 10, 11 et 12 GNF le gramme, médiane 11.
    const candidate = { id: 'n', type: 'depense' as const, amount: 30_000, motif: 'riz', quantity: 2000, unit: 'g' as const };
    const others = [tx('a', 10_000, 1000, 'g'), tx('b', 11_000, 1000, 'g'), tx('c', 12_000, 1000, 'g')];
    const advice = priceAdvice(candidate, others);
    expect(advice?.kind).toBe('cheaper');
    // Économie : (15 - 11) GNF × 2 000 g = 8 000 GNF.
    expect(advice?.saving).toBe(8000);
  });

  it('dit « bon prix » quand le prix reste dans les repères', () => {
    const candidate = { id: 'n', type: 'depense' as const, amount: 11_000, motif: 'riz', quantity: 1000, unit: 'g' as const };
    const others = [tx('a', 10_000, 1000, 'g'), tx('b', 11_000, 1000, 'g'), tx('c', 12_000, 1000, 'g')];
    const advice = priceAdvice(candidate, others);
    expect(advice?.kind).toBe('fair');
    expect(advice?.saving).toBe(0);
  });

  it('ne compare pas sans au moins deux achats comparables', () => {
    const candidate = { id: 'n', type: 'depense' as const, amount: 30_000, motif: 'riz', quantity: 3, unit: 'unite' as const };
    expect(priceAdvice(candidate, [tx('a', 10_000, 1, 'unite')])).toBeUndefined();
  });

  it('ignore les unités différentes et les motifs différents', () => {
    const candidate = { id: 'n', type: 'depense' as const, amount: 30_000, motif: 'riz', quantity: 3, unit: 'unite' as const };
    const others = [tx('a', 10_000, 1000, 'g'), tx('b', 10_000, 1000, 'g'), tx('c', 10_000, 1, 'unite', 'Huile')];
    expect(priceAdvice(candidate, others)).toBeUndefined();
  });

  it('affiche le prix au kilo pour les grammes', () => {
    expect(displayPrice(11, 'g')).toBe(11_000);
    expect(displayPrice(11, 'unite')).toBe(11);
  });
});
