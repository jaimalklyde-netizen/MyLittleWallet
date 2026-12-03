import type { Budget, BudgetAlert, Category, Transaction } from '../db';
import { formatGNF } from '../format';

// Budgets et alertes (cahier, section 8). Calcul local et immédiat. Seule la dépense de l'espace personnel compte.

export const GLOBAL_BUDGET_ID = 'global';
// Seuils des budgets par catégorie. Le budget mensuel global n'alerte plus sur son montant : c'est l'alerte sur les entrées.
export const ALERT_THRESHOLDS = [80, 100] as const;
export const INCOME_ALERT_ID = 'income';
export const INCOME_ALERT_LABEL = 'Dépenses du mois';

export function budgetIdFor(categoryId?: string): string {
  return categoryId ? `cat:${categoryId}` : GLOBAL_BUDGET_ID;
}

export function alertId(budgetId: string, month: string, threshold: number): string {
  return `${budgetId}|${month}|${threshold}`;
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
  existingIds: ReadonlySet<string>;
  triggeredAt: string;
}

// Alertes dues : un seuil atteint et jamais déclenché pour ce budget et ce mois.
// Une alerte, une fois créée, n'est pas recréée si la dépense baisse puis remonte.
export function dueAlerts(input: AlertInput): BudgetAlert[] {
  const due: BudgetAlert[] = [];
  for (const budget of input.budgets) {
    if (budget.amount <= 0 || budget.id === GLOBAL_BUDGET_ID) continue;
    const spent = monthSpend(input.transactions, input.month, budget.categoryId);
    const categoryName = input.categories.find((c) => c.id === budget.categoryId)?.name ?? 'Autre';
    const label = budget.categoryId ? `Budget ${categoryName}` : 'Budget mensuel';
    for (const threshold of ALERT_THRESHOLDS) {
      if (spent * 100 < budget.amount * threshold) continue;
      const id = alertId(budget.id, input.month, threshold);
      if (input.existingIds.has(id)) continue;
      due.push({
        id,
        budgetId: budget.id,
        month: input.month,
        threshold,
        triggeredAt: input.triggeredAt,
        spent,
        budget: budget.amount,
        label,
      });
    }
  }
  return due;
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
  existingIds: ReadonlySet<string>;
  triggeredAt: string;
}

// Alerte sur les dépenses du mois rapportées aux entrées du mois, au pourcentage choisi par l'utilisateur.
// Pas d'alerte sans entrée (rien à comparer) ni sans pourcentage (fonction désactivée).
// Recalculée à chaque appel : plusieurs entrées et plusieurs dépenses sont prises en compte.
export function incomeAlertDue(input: IncomeAlertInput): BudgetAlert | null {
  const { percent } = input;
  if (percent === undefined || percent <= 0) return null;
  const incomes = monthIncome(input.transactions, input.month);
  if (incomes <= 0) return null;
  const spent = monthSpend(input.transactions, input.month);
  if (spent * 100 < incomes * percent) return null;
  const id = alertId(INCOME_ALERT_ID, input.month, percent);
  if (input.existingIds.has(id)) return null;
  return {
    id,
    budgetId: INCOME_ALERT_ID,
    month: input.month,
    threshold: percent,
    triggeredAt: input.triggeredAt,
    spent,
    budget: incomes,
    label: INCOME_ALERT_LABEL,
    basis: 'income',
  };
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
