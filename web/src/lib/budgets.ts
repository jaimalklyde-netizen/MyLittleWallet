import type { AlertState, Budget, BudgetAlert, Category, Transaction } from '../db';
import { formatGNF } from '../format';

// Budgets et alertes (cahier, section 8). Calcul local et immédiat. Seule la dépense de l'espace personnel compte.
// Une alerte se déclenche à chaque franchissement à la hausse d'un seuil. Une baisse (dépense supprimée, entrée ajoutée)
// réarme le seuil : une remontée ultérieure déclenche de nouveau une alerte.

export const GLOBAL_BUDGET_ID = 'global';
// Seuils des budgets par catégorie. Le budget mensuel global n'alerte plus sur son montant : c'est l'alerte sur les entrées.
export const ALERT_THRESHOLDS = [80, 100] as const;
export const INCOME_ALERT_ID = 'income';
export const INCOME_ALERT_LABEL = 'Dépenses du mois';

export function budgetIdFor(categoryId?: string): string {
  return categoryId ? `cat:${categoryId}` : GLOBAL_BUDGET_ID;
}

// Clé d'un seuil : budget, mois et seuil. Stable d'une vérification à l'autre (c'est la clé de l'état).
export function alertId(budgetId: string, month: string, threshold: number): string {
  return `${budgetId}|${month}|${threshold}`;
}

// Identifiant d'une alerte précise : une même clé peut se déclencher plusieurs fois dans le mois.
export function crossingId(key: string, triggeredAt: string): string {
  return `${key}|${triggeredAt}`;
}

// Dépense du mois d'un budget (global si categoryId absent). Les entrées ne comptent pas.
export function monthSpend(transactions: Transaction[], month: string, categoryId?: string): number {
  let total = 0;
  for (const t of transactions) {
    if (t.deletedAt || t.space !== 'personnel' || t.type !== 'depense') continue;
    if (!t.date.startsWith(month)) continue;
    if (categoryId !== undefined && t.categoryId !== categoryId) continue;
    total += t.amount;
  }
  return total;
}

// Budget global : la ligne « global » de la table, sinon le montant saisi à l'onboarding (profil).
export function effectiveBudgets(rows: Budget[], monthlyBudget?: number): Budget[] {
  const list = rows.filter((b) => b.amount > 0);
  if (!list.some((b) => b.id === GLOBAL_BUDGET_ID) && monthlyBudget && monthlyBudget > 0) {
    list.push({ id: GLOBAL_BUDGET_ID, amount: monthlyBudget });
  }
  return list;
}

export interface AlertInput {
  transactions: Transaction[];
  budgets: Budget[];
  categories: Category[];
  month: string;
  /** Dernier état connu de chaque seuil (clé = alertId) : true = au-dessus. Absent = au-dessous. */
  previous: ReadonlyMap<string, boolean>;
  triggeredAt: string;
}

export interface AlertOutcome {
  /** Alertes déclenchées ici : seulement les franchissements à la hausse. */
  alerts: BudgetAlert[];
  /** États à enregistrer pour la prochaine vérification, pour chaque seuil évalué. */
  states: AlertState[];
}

interface Evaluation {
  key: string;
  above: boolean;
  alert: Omit<BudgetAlert, 'id' | 'triggeredAt'>;
}

// Un seuil déclenche seulement s'il est au-dessus maintenant et qu'il était au-dessous (ou inconnu) avant.
function settle(evaluations: Evaluation[], previous: ReadonlyMap<string, boolean>, triggeredAt: string): AlertOutcome {
  const alerts: BudgetAlert[] = [];
  const states: AlertState[] = [];
  for (const { key, above, alert } of evaluations) {
    if (above && !(previous.get(key) ?? false)) {
      alerts.push({ ...alert, id: crossingId(key, triggeredAt), triggeredAt });
    }
    states.push({ key, above });
  }
  return { alerts, states };
}

// Alertes dues : un seuil de budget par catégorie vient d'être franchi à la hausse.
export function dueAlerts(input: AlertInput): AlertOutcome {
  const evaluations: Evaluation[] = [];
  for (const budget of input.budgets) {
    if (budget.amount <= 0 || budget.id === GLOBAL_BUDGET_ID) continue;
    const spent = monthSpend(input.transactions, input.month, budget.categoryId);
    const categoryName = input.categories.find((c) => c.id === budget.categoryId)?.name ?? 'Autre';
    const label = budget.categoryId ? `Budget ${categoryName}` : 'Budget mensuel';
    for (const threshold of ALERT_THRESHOLDS) {
      evaluations.push({
        key: alertId(budget.id, input.month, threshold),
        above: spent * 100 >= budget.amount * threshold,
        alert: { budgetId: budget.id, month: input.month, threshold, spent, budget: budget.amount, label },
      });
    }
  }
  return settle(evaluations, input.previous, input.triggeredAt);
}

// Entrées du mois (espace personnel, hors suppressions). Plusieurs entrées s'additionnent.
export function monthIncome(transactions: Transaction[], month: string): number {
  let total = 0;
  for (const t of transactions) {
    if (t.deletedAt || t.space !== 'personnel' || t.type !== 'entree') continue;
    if (!t.date.startsWith(month)) continue;
    total += t.amount;
  }
  return total;
}

export interface IncomeAlertInput {
  transactions: Transaction[];
  month: string;
  percent: number | undefined;
  previous: ReadonlyMap<string, boolean>;
  triggeredAt: string;
}

// Alerte sur les dépenses du mois rapportées aux entrées du mois, au pourcentage choisi par l'utilisateur.
// Pas d'alerte sans entrée (rien à comparer) ni sans pourcentage (fonction désactivée).
// Calculée à chaque appel : plusieurs entrées et plusieurs dépenses sont prises en compte.
export function incomeAlertDue(input: IncomeAlertInput): AlertOutcome {
  const { percent } = input;
  if (percent === undefined || percent <= 0) return { alerts: [], states: [] };
  const incomes = monthIncome(input.transactions, input.month);
  if (incomes <= 0) return { alerts: [], states: [] };
  const spent = monthSpend(input.transactions, input.month);
  return settle(
    [
      {
        key: alertId(INCOME_ALERT_ID, input.month, percent),
        above: spent * 100 >= incomes * percent,
        alert: {
          budgetId: INCOME_ALERT_ID,
          month: input.month,
          threshold: percent,
          spent,
          budget: incomes,
          label: INCOME_ALERT_LABEL,
          basis: 'income',
        },
      },
    ],
    input.previous,
    input.triggeredAt,
  );
}

// Texte de l'alerte, conforme au cahier : « Budget mensuel atteint à 80 % : il reste 300 000 GNF. »
export function alertMessage(alert: Pick<BudgetAlert, 'label' | 'threshold' | 'spent' | 'budget' | 'basis'>): string {
  if (alert.basis === 'income') {
    if (alert.spent >= alert.budget) {
      return `Dépenses supérieures aux entrées du mois : ${formatGNF(alert.spent)} sur ${formatGNF(alert.budget)}.`;
    }
    return `Dépenses atteintes à ${alert.threshold} % des entrées : ${formatGNF(alert.spent)} sur ${formatGNF(alert.budget)}.`;
  }
  const remaining = alert.budget - alert.spent;
  if (remaining >= 0) return `${alert.label} atteint à ${alert.threshold} % : il reste ${formatGNF(remaining)}.`;
  return `${alert.label} dépassé : ${formatGNF(-remaining)} au-dessus du budget.`;
}
