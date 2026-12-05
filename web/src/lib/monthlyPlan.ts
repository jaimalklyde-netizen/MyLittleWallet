// Plan d'économies du mois : chaque poste de dépense reçoit un objectif de baisse par rapport au mois précédent.
// Taux : 10 % au minimum, 50 % au maximum, plus les postes pèsent lourd, plus le taux monte (poids dans le mois précédent).
// Le plan propose ; il n'impose rien. Fonction pure, calcul local.

import type { Category, Transaction } from '../db';
import { previousMonth } from './optimize';
import { activeTransactions, inMonth } from './stats';

export const MIN_RATE = 0.1;
export const MAX_RATE = 0.5;
const NO_CATEGORY = '__sans__';

export interface PlanLine {
  categoryId?: string;
  name: string;
  /** Dépense du mois précédent sur ce poste. */
  baseline: number;
  /** Objectif pour le mois courant (entier, GNF). */
  target: number;
  /** Dépensé jusqu'ici ce mois-ci. */
  spent: number;
  /** Taux de baisse visé, entre MIN_RATE et MAX_RATE. */
  rate: number;
  saving: number;
}

export interface MonthlyPlan {
  month: string;
  baselineMonth: string;
  baselineTotal: number;
  targetTotal: number;
  spentTotal: number;
  savingTotal: number;
  /** Baisse globale visée, en pourcentage entier (10 à 50 quand le mois précédent a des dépenses). */
  reductionPercent: number;
  lines: PlanLine[];
}

function sumByCategory(items: Transaction[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const t of items) {
    const key = t.categoryId ?? NO_CATEGORY;
    totals.set(key, (totals.get(key) ?? 0) + t.amount);
  }
  return totals;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Plan du mois, ou undefined sans dépense le mois précédent (rien à comparer). */
export function monthlyPlan(transactions: Transaction[], categories: Category[], month: string): MonthlyPlan | undefined {
  const baselineMonth = previousMonth(month);
  const personal = activeTransactions(transactions).filter((t) => t.type === 'depense');
  const baseline = sumByCategory(inMonth(personal, baselineMonth));
  const spent = sumByCategory(inMonth(personal, month));
  const baselineTotal = [...baseline.values()].reduce((sum, value) => sum + value, 0);
  if (baselineTotal <= 0) return undefined;

  const names = new Map(categories.map((c) => [c.id, c.name]));
  const lines: PlanLine[] = [...baseline.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([key, base]) => {
      const share = base / baselineTotal;
      const rate = clamp(MIN_RATE + (MAX_RATE - MIN_RATE) * share, MIN_RATE, MAX_RATE);
      const target = Math.round(base * (1 - rate));
      return {
        categoryId: key === NO_CATEGORY ? undefined : key,
        name: key === NO_CATEGORY ? 'Autre' : (names.get(key) ?? 'Autre'),
        baseline: base,
        target,
        spent: spent.get(key) ?? 0,
        rate,
        saving: base - target,
      };
    });

  const targetTotal = lines.reduce((sum, line) => sum + line.target, 0);
  const savingTotal = baselineTotal - targetTotal;
  const spentTotal = [...spent.values()].reduce((sum, value) => sum + value, 0);
  return {
    month,
    baselineMonth,
    baselineTotal,
    targetTotal,
    spentTotal,
    savingTotal,
    reductionPercent: Math.round((savingTotal / baselineTotal) * 100),
    lines,
  };
}
