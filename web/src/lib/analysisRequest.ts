// Données envoyées au serveur pour l'analyse du mois : totaux agrégés seulement.
// Aucun motif, aucune date précise, aucune adresse ni note. Seuls les noms de postes et de budgets voyagent (ils sont choisis par l'utilisateur).

import type { Budget, Category, Transaction } from '../db';
import { GLOBAL_BUDGET_ID, effectiveBudgets, monthSpend } from './budgets';
import { previousMonth } from './optimize';
import { activeTransactions, inMonth, sumByType } from './stats';

export const MAX_LIST = 30;
export const MAX_HISTORY = 12;
const MAX_NAME = 80;

export interface AnalysisRequest {
  month: string;
  incomes: number;
  expenses: number;
  daysElapsed: number;
  categories: { name: string; amount: number; previousAmount: number }[];
  budgets: { name: string; amount: number; kind: 'mensuel' | 'categorie' }[];
  history: { month: string; incomes: number; expenses: number }[];
}

export interface AnalysisInput {
  transactions: Transaction[];
  categories: Category[];
  budgets: Budget[];
  monthlyBudget?: number;
  /** Mois analysé, AAAA-MM (le mois courant). */
  month: string;
  /** Date du jour, AAAA-MM-JJ : sert à la projection de fin de mois. */
  today: string;
}

// Décale un mois AAAA-MM de `delta` mois (négatif pour revenir en arrière).
export function addMonths(month: string, delta: number): string {
  const [year, value] = month.split('-').map(Number);
  const date = new Date(year, value - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  for (let cursor = from; cursor <= to; cursor = addMonths(cursor, 1)) months.push(cursor);
  return months;
}

function daysInMonth(month: string): number {
  const [year, value] = month.split('-').map(Number);
  return new Date(year, value, 0).getDate();
}

export function buildAnalysisRequest(input: AnalysisInput): AnalysisRequest {
  // L'analyse porte sur l'espace personnel. Les autres espaces ont leurs propres soldes.
  const personal = activeTransactions(input.transactions);
  const previous = previousMonth(input.month);
  const rows = inMonth(personal, input.month);

  const firstMonth = personal.reduce<string | undefined>((earliest, t) => {
    const month = t.date.slice(0, 7);
    return earliest === undefined || month < earliest ? month : earliest;
  }, undefined);
  const windowStart = addMonths(previous, -(MAX_HISTORY - 1));
  const history =
    firstMonth === undefined
      ? []
      : monthsBetween(firstMonth > windowStart ? firstMonth : windowStart, previous).map((month) => {
          const monthRows = inMonth(personal, month);
          return { month, incomes: sumByType(monthRows, 'entree'), expenses: sumByType(monthRows, 'depense') };
        });

  const categories = input.categories
    .filter((c) => c.active && c.kind === 'depense' && (c.space ?? 'personnel') === 'personnel')
    .map((c) => ({
      name: c.name.slice(0, MAX_NAME),
      amount: monthSpend(personal, input.month, c.id),
      previousAmount: monthSpend(personal, previous, c.id),
    }))
    .filter((c) => c.amount > 0 || c.previousAmount > 0)
    .slice(0, MAX_LIST);

  const budgets = effectiveBudgets(input.budgets, input.monthlyBudget)
    .map((b) =>
      b.id === GLOBAL_BUDGET_ID
        ? { name: 'Budget mensuel', amount: b.amount, kind: 'mensuel' as const }
        : {
            name: (input.categories.find((c) => c.id === b.categoryId)?.name ?? 'Budget').slice(0, MAX_NAME),
            amount: b.amount,
            kind: 'categorie' as const,
          },
    )
    .slice(0, MAX_LIST);

  const total = daysInMonth(input.month);
  const isCurrent = input.month === input.today.slice(0, 7);
  const daysElapsed = isCurrent ? Math.min(Math.max(Number(input.today.slice(8, 10)), 1), total) : total;

  return {
    month: input.month,
    incomes: sumByType(rows, 'entree'),
    expenses: sumByType(rows, 'depense'),
    daysElapsed,
    categories,
    budgets,
    history,
  };
}
