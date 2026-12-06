// Patrimoine et dépenses récurrentes, calculés sur l'appareil à partir des opérations.
import type { Transaction } from '../db';
import { motifKey } from './normalize';

export interface Wealth {
  savings: number; // épargne : versements moins retraits
  investments: number; // investissement : achats moins revenus encaissés (montant placé)
  debt: number; // dette : emprunts reçus moins remboursements (reste à payer, jamais négatif)
  net: number;
}

function alive(transactions: Transaction[]): Transaction[] {
  return transactions.filter((t) => !t.deletedAt);
}

// Sens des espaces : épargne « entree » = versement ; investissement « depense » = achat ; dette « entree » = emprunt reçu.
export function computeWealth(transactions: Transaction[]): Wealth {
  let savings = 0;
  let investments = 0;
  let debt = 0;
  for (const t of alive(transactions)) {
    const sign = t.type === 'entree' ? 1 : t.type === 'depense' ? -1 : 0;
    if (t.space === 'epargne') savings += sign * t.amount;
    else if (t.space === 'investissement') investments -= sign * t.amount;
    else if (t.space === 'dette') debt += sign * t.amount;
  }
  savings = Math.max(0, savings);
  investments = Math.max(0, investments);
  debt = Math.max(0, debt);
  return { savings, investments, debt, net: savings + investments - debt };
}

export interface Recurring {
  motif: string;
  months: number; // nombre de mois distincts où le motif apparaît
  typical: number; // montant médian
  lastDate: string;
}

const MIN_MONTHS = 3;
const MAX_SPREAD = 0.2; // montants à ±20 % de la médiane

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Dépenses personnelles qui reviennent chaque mois (abonnements, loyer, forfaits) : au moins 3 mois, montant stable.
export function detectRecurring(transactions: Transaction[]): Recurring[] {
  const groups = new Map<string, Transaction[]>();
  for (const t of alive(transactions)) {
    if (t.type !== 'depense' || t.space !== 'personnel') continue;
    const key = motifKey(t.motif);
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const found: Recurring[] = [];
  for (const rows of groups.values()) {
    const months = new Set(rows.map((t) => t.date.slice(0, 7)));
    if (months.size < MIN_MONTHS) continue;
    const typical = median(rows.map((t) => t.amount));
    if (typical <= 0 || rows.some((t) => Math.abs(t.amount - typical) > typical * MAX_SPREAD)) continue;
    const last = rows.reduce((a, b) => (a.date >= b.date ? a : b));
    found.push({ motif: last.motif, months: months.size, typical, lastDate: last.date });
  }
  return found.sort((a, b) => b.typical - a.typical);
}
