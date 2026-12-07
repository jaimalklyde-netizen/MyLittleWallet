// Finances avancées, gardées dans le profil (synchronisé entre appareils avec les réglages) :
// opérations récurrentes, objectifs d'épargne, plan de remboursement des dettes, soldes réels des portefeuilles.
import type { OperationSpace, Transaction, TxType } from '../db';

export interface Recurrence {
  id: string;
  type: Exclude<TxType, 'transfert'>;
  amount: number;
  motif: string;
  categoryId?: string;
  space: OperationSpace;
  paymentMode?: string;
  /** Jour du mois (1 à 28) où l'opération est créée. */
  day: number;
  /** Premier mois concerné (AAAA-MM). */
  from: string;
  active: boolean;
}

export interface SavingsGoal {
  id: string;
  name: string;
  target: number;
  /** Date cible (AAAA-MM-JJ). */
  by: string;
}

export interface FinanceSettings {
  recurring?: Recurrence[];
  goals?: SavingsGoal[];
  /** Montant remboursé chaque mois sur les dettes (plan de remboursement). */
  debtMonthly?: number;
  /** Taux d'intérêt annuel de la dette, en pourcentage (0 si sans intérêts). */
  debtRate?: number;
  /** Solde réel déclaré par portefeuille (mode de paiement), pour le rapprochement. */
  walletChecks?: Record<string, { real: number; at: string }>;
}

// Identifiant stable d'une occurrence : un seul exemplaire par mois, même si deux appareils la créent.
export function occurrenceId(recurrenceId: string, month: string): string {
  return `rec-${recurrenceId}-${month}`;
}

function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** Occurrences échues (jour atteint) et absentes, depuis le premier mois de chaque récurrence jusqu'à aujourd'hui. */
export function dueOccurrences(
  recurring: Recurrence[],
  today: string,
  existingIds: Set<string>,
): { id: string; recurrence: Recurrence; date: string }[] {
  const due: { id: string; recurrence: Recurrence; date: string }[] = [];
  const thisMonth = today.slice(0, 7);
  for (const r of recurring) {
    if (!r.active || r.amount <= 0) continue;
    const day = Math.min(28, Math.max(1, Math.round(r.day)));
    for (let month = r.from; month <= thisMonth; month = nextMonth(month)) {
      const date = `${month}-${String(day).padStart(2, '0')}`;
      if (date > today) break;
      const id = occurrenceId(r.id, month);
      if (!existingIds.has(id)) due.push({ id, recurrence: r, date });
    }
  }
  return due;
}

/** Échéances des 7 prochains jours (rappel avant échéance). */
export function upcoming(recurring: Recurrence[], today: string, days = 7): { recurrence: Recurrence; date: string }[] {
  const start = new Date(`${today}T12:00:00`);
  const out: { recurrence: Recurrence; date: string }[] = [];
  for (let i = 1; i <= days; i += 1) {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    for (const r of recurring) {
      if (r.active && d.getDate() === Math.min(28, Math.max(1, r.day))) {
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        if (iso.slice(0, 7) >= r.from) out.push({ recurrence: r, date: iso });
      }
    }
  }
  return out;
}

export interface GoalProgress {
  percent: number;
  missing: number;
  /** Montant à mettre de côté chaque mois jusqu'à la date cible (0 si atteint). */
  perMonth: number;
  monthsLeft: number;
}

function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm);
}

/** Avancement d'un objectif, l'épargne disponible étant répartie dans l'ordre des objectifs. */
export function goalProgress(goal: SavingsGoal, available: number, today: string): GoalProgress {
  const saved = Math.max(0, Math.min(goal.target, available));
  const missing = Math.max(0, goal.target - saved);
  const monthsLeft = Math.max(1, monthsBetween(today, goal.by) + 1);
  return {
    percent: goal.target > 0 ? Math.round((saved / goal.target) * 100) : 0,
    missing,
    perMonth: missing === 0 ? 0 : Math.ceil(missing / monthsLeft),
    monthsLeft,
  };
}

/** Plan de remboursement : nombre de mois et mois de fin, au rythme mensuel choisi. */
export function debtPayoff(debt: number, monthly: number, today: string): { months: number; endMonth: string } | null {
  if (debt <= 0 || monthly <= 0) return null;
  const months = Math.ceil(debt / monthly);
  let month = today.slice(0, 7);
  for (let i = 0; i < months; i += 1) month = nextMonth(month);
  return { months, endMonth: month };
}

export interface WalletLine {
  mode: string;
  computed: number;
  real?: number;
  gap?: number;
  checkedAt?: string;
}

/** Solde calculé par portefeuille (entrées moins sorties) et écart avec le solde réel déclaré. */
export function walletLines(transactions: Transaction[], modes: string[], checks: FinanceSettings['walletChecks'] = {}): WalletLine[] {
  return modes.map((mode) => {
    let computed = 0;
    for (const t of transactions) {
      if (t.deletedAt || t.paymentMode !== mode) continue;
      if (t.type === 'entree') computed += t.amount;
      else if (t.type === 'depense') computed -= t.amount;
    }
    const check = checks[mode];
    return check ? { mode, computed, real: check.real, gap: check.real - computed, checkedAt: check.at } : { mode, computed };
  });
}

export interface AmortizationRow {
  month: string;
  payment: number;
  interest: number;
  principal: number;
  remaining: number;
}

/**
 * Échéancier mois par mois : intérêts au taux annuel / 12 sur le reste dû, le reste de la mensualité rembourse le capital.
 * Renvoie null si la mensualité ne couvre pas les intérêts (la dette ne baisserait jamais). 600 mois au plus.
 */
export function amortization(debt: number, monthly: number, annualRate: number, today: string): { rows: AmortizationRow[]; totalInterest: number } | null {
  if (debt <= 0 || monthly <= 0) return null;
  const rate = Math.max(0, annualRate) / 100 / 12;
  if (debt * rate >= monthly) return null;
  const rows: AmortizationRow[] = [];
  let remaining = debt;
  let month = today.slice(0, 7);
  let totalInterest = 0;
  while (remaining > 0 && rows.length < 600) {
    month = nextMonth(month);
    const interest = Math.round(remaining * rate);
    const payment = Math.min(monthly, remaining + interest);
    const principal = payment - interest;
    remaining = Math.max(0, remaining - principal);
    totalInterest += interest;
    rows.push({ month, payment, interest, principal, remaining });
  }
  return { rows, totalInterest };
}
