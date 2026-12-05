// Plan d'économies du mois : chaque sortie d'argent reçoit un objectif de baisse par rapport au mois précédent.
// Sorties prises en compte : dépenses personnelles, achats d'investissement, remboursements de dette, charges et achats Mashia.
// Hors plan : l'épargne (un versement n'est pas une dépense, un retrait n'en est pas une non plus).
// Engagements fixes (remboursements de dette, charges Mashia récurrentes) : maintenus au niveau du mois précédent.
// Taux variables : 10 % au minimum, 50 % au maximum ; plus un poste pèse lourd, plus son taux monte.
// Le plan propose ; il n'impose rien. Fonction pure, calcul local.

import type { Category, MashiaCharge, MashiaPurchase, OperationSpace, Transaction } from '../db';
import { previousMonth } from './optimize';
import { normalizeMotif } from './normalize';
import { spaceInfo } from './spaces';

export const MIN_RATE = 0.1;
export const MAX_RATE = 0.5;
const NO_CATEGORY = '__sans__';
// Espaces dont les sorties entrent dans le plan. L'épargne en est exclue (voir l'en-tête).
const PLANNED_SPACES: readonly OperationSpace[] = ['personnel', 'investissement', 'dette'];
// Dette : les remboursements sont contractuels, le plan ne vise pas de baisse dessus.
const FIXED_SPACES: readonly OperationSpace[] = ['dette'];

export interface PlanSource {
  transactions: Transaction[];
  categories: Category[];
  charges?: MashiaCharge[];
  purchases?: MashiaPurchase[];
}

export interface PlanLine {
  /** Clé stable du poste (espace, catégorie ou nature Mashia). */
  key: string;
  /** Libellé affiché : « Nourriture », « Investissement · Actions », « Mashia · Loyer ». */
  name: string;
  /** Dépense du mois précédent sur ce poste. */
  baseline: number;
  /** Objectif pour le mois courant (entier, GNF). */
  target: number;
  /** Dépensé jusqu'ici ce mois-ci. */
  spent: number;
  /** Taux de baisse visé : entre MIN_RATE et MAX_RATE, ou 0 pour un engagement fixe. */
  rate: number;
  /** Engagement fixe : maintenu au niveau du mois précédent. */
  fixed: boolean;
  saving: number;
}

export interface MonthlyPlan {
  month: string;
  baselineMonth: string;
  baselineTotal: number;
  targetTotal: number;
  spentTotal: number;
  savingTotal: number;
  /** Baisse globale visée, en pourcentage entier. */
  reductionPercent: number;
  lines: PlanLine[];
}

interface Outflow {
  key: string;
  name: string;
  amount: number;
  date: string;
  fixed: boolean;
}

function outflows(source: PlanSource): Outflow[] {
  const names = new Map(source.categories.map((c) => [c.id, c.name]));
  const items: Outflow[] = [];
  for (const t of source.transactions) {
    if (t.deletedAt || t.type !== 'depense' || !PLANNED_SPACES.includes(t.space as OperationSpace)) continue;
    const space = t.space as OperationSpace;
    const category = (t.categoryId && names.get(t.categoryId)) || 'Autre';
    const label = space === 'personnel' ? category : `${spaceInfo(space).label} · ${category}`;
    items.push({
      key: `${space}|${t.categoryId ?? NO_CATEGORY}`,
      name: label,
      amount: t.amount,
      date: t.date,
      fixed: FIXED_SPACES.includes(space),
    });
  }
  for (const charge of source.charges ?? []) {
    if (charge.deletedAt) continue;
    items.push({
      key: `mashia-charge|${normalizeMotif(charge.nature)}`,
      name: `Mashia · ${charge.nature.trim()}`,
      amount: charge.amount,
      date: charge.date,
      fixed: charge.recurring,
    });
  }
  for (const purchase of source.purchases ?? []) {
    if (purchase.deletedAt) continue;
    items.push({
      key: `mashia-achat|${normalizeMotif(purchase.nature)}`,
      name: `Mashia · Achats : ${purchase.nature.trim()}`,
      amount: purchase.totalPrice,
      date: purchase.date,
      fixed: false,
    });
  }
  return items;
}

function totalsIn(items: Outflow[], month: string): Map<string, { name: string; amount: number; fixed: boolean }> {
  const totals = new Map<string, { name: string; amount: number; fixed: boolean }>();
  for (const item of items) {
    if (!item.date.startsWith(month)) continue;
    const current = totals.get(item.key);
    totals.set(item.key, {
      name: item.name,
      amount: (current?.amount ?? 0) + item.amount,
      fixed: item.fixed,
    });
  }
  return totals;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Plan du mois, ou undefined sans sortie le mois précédent (rien à comparer). */
export function monthlyPlan(source: PlanSource, month: string): MonthlyPlan | undefined {
  const baselineMonth = previousMonth(month);
  const items = outflows(source);
  const baseline = totalsIn(items, baselineMonth);
  const spent = totalsIn(items, month);
  const baselineTotal = [...baseline.values()].reduce((sum, value) => sum + value.amount, 0);
  if (baselineTotal <= 0) return undefined;

  const lines: PlanLine[] = [...baseline.entries()]
    .sort((a, b) => b[1].amount - a[1].amount)
    .map(([key, entry]) => {
      const share = entry.amount / baselineTotal;
      const rate = entry.fixed ? 0 : clamp(MIN_RATE + (MAX_RATE - MIN_RATE) * share, MIN_RATE, MAX_RATE);
      const target = Math.round(entry.amount * (1 - rate));
      return {
        key,
        name: entry.name,
        baseline: entry.amount,
        target,
        spent: spent.get(key)?.amount ?? 0,
        rate,
        fixed: entry.fixed,
        saving: entry.amount - target,
      };
    });

  const targetTotal = lines.reduce((sum, line) => sum + line.target, 0);
  const savingTotal = baselineTotal - targetTotal;
  // Dépensé : toutes les sorties du mois, y compris les postes absents du mois précédent.
  const spentTotal = [...spent.values()].reduce((sum, value) => sum + value.amount, 0);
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
