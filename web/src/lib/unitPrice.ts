// Comparaison de prix au même achat : une dépense avec quantité (pièces ou grammes) est comparée à la médiane
// du prix unitaire des mêmes motifs. Le prix au kilo est affiché pour les grammes. Fonction pure, sans réseau.

import type { QuantityUnit, Transaction } from '../db';
import { formatGNF } from '../format';
import { motifKey } from './normalize';

/** Écart au-delà duquel le prix est signalé comme plus cher que d'habitude (10 %). */
export const CHEAPER_RATIO = 1.1;

export type PriceAdvice =
  | { kind: 'missing-quantity'; text: string; saving: 0 }
  | { kind: 'cheaper'; text: string; saving: number }
  | { kind: 'fair'; text: string; saving: 0 };

type PriceSource = Pick<Transaction, 'id' | 'type' | 'amount' | 'motif' | 'quantity' | 'unit' | 'deletedAt'>;

// Prix par unité d'affichage : une pièce, ou un kilo pour les grammes.
export function displayPrice(unitPrice: number, unit: QuantityUnit): number {
  return unit === 'g' ? unitPrice * 1000 : unitPrice;
}

export function unitLabel(unit: QuantityUnit): string {
  return unit === 'g' ? 'kg' : 'pièce';
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Conseil pour une dépense : quantité manquante, prix plus cher que d'habitude (avec l'économie), ou bon prix.
// Sans au moins deux achats comparables du même motif et de la même unité, rien n'est dit.
export function priceAdvice(candidate: PriceSource, history: Transaction[]): PriceAdvice | undefined {
  if (candidate.type !== 'depense' || candidate.deletedAt) return undefined;
  if (!candidate.quantity || !candidate.unit) {
    return {
      kind: 'missing-quantity',
      text: 'Note la quantité (pièces ou grammes) : on pourra comparer ce prix à tes achats habituels.',
      saving: 0,
    };
  }
  const key = motifKey(candidate.motif);
  if (!key || candidate.amount <= 0) return undefined;
  const unit = candidate.unit;
  const peers = history
    .filter(
      (t) =>
        t.id !== candidate.id &&
        !t.deletedAt &&
        t.type === 'depense' &&
        t.unit === unit &&
        (t.quantity ?? 0) > 0 &&
        motifKey(t.motif) === key,
    )
    .map((t) => t.amount / (t.quantity ?? 1));
  if (peers.length < 2) return undefined;

  const unitPrice = candidate.amount / candidate.quantity;
  const usual = median(peers);
  const label = unitLabel(unit);
  if (unitPrice > usual * CHEAPER_RATIO) {
    const saving = Math.round((unitPrice - usual) * candidate.quantity);
    return {
      kind: 'cheaper',
      text: `Tu paies ${formatGNF(Math.round(displayPrice(unitPrice, unit)))} par ${label}, ton prix habituel est ${formatGNF(Math.round(displayPrice(usual, unit)))}. Au prix habituel, tu économiserais ${formatGNF(saving)}.`,
      saving,
    };
  }
  return {
    kind: 'fair',
    text: `Bon prix : ${formatGNF(Math.round(displayPrice(unitPrice, unit)))} par ${label}, dans tes repères habituels.`,
    saving: 0,
  };
}
