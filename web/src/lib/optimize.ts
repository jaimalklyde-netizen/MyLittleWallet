import type { Budget, Category, Transaction } from '../db';
import { formatGNF, localDate } from '../format';
import { GLOBAL_BUDGET_ID, monthSpend } from './budgets';
import { motifKey } from './normalize';
import { median } from './stats';

// Règles d'optimisation locales, sans IA (cahier, section 9). Chaque recommandation : fait, chiffre, économie, action.

export interface Recommendation {
  id: string;
  fact: string;
  /** Économie estimée, en GNF. */
  saving: number;
  action: string;
}

export interface OptimizeInput {
  transactions: Transaction[];
  categories: Category[];
  budgets: Budget[];
  /** Mois analysé, AAAA-MM. */
  month: string;
}

const REPEAT_LIMIT = 10;
const OUTLIER_RATIO = 3;
const MIN_HISTORY = 3;

export function previousMonth(month: string): string {
  const [year, value] = month.split('-').map(Number);
  return localDate(new Date(year, value - 2, 1)).slice(0, 7);
}

function decimal(value: number): string {
  return value.toFixed(1).replace('.', ',');
}

export function recommendations(input: OptimizeInput): Recommendation[] {
  const { transactions, categories, budgets, month } = input;
  const prev = previousMonth(month);
  const nameOf = (categoryId?: string) => categories.find((c) => c.id === categoryId)?.name ?? 'Autre';
  const recs: Recommendation[] = [];

  // 1. Budget dépassé (global ou par catégorie).
  for (const budget of budgets) {
    if (budget.amount <= 0) continue;
    const spent = monthSpend(transactions, month, budget.categoryId);
    if (spent <= budget.amount) continue;
    const over = spent - budget.amount;
    if (budget.categoryId) {
      const name = nameOf(budget.categoryId);
      recs.push({
        id: `budget-${budget.id}`,
        fact: `${name} dépasse son budget : ${formatGNF(spent)} dépensés pour ${formatGNF(budget.amount)} prévus.`,
        saving: over,
        action: `Réduire ${name} de ${formatGNF(over)} pour rester dans le budget.`,
      });
    } else {
      recs.push({
        id: `budget-${GLOBAL_BUDGET_ID}`,
        fact: `Le budget mensuel est dépassé : ${formatGNF(spent)} dépensés pour ${formatGNF(budget.amount)} prévus.`,
        saving: over,
        action: `Réduire les dépenses de ${formatGNF(over)} pour rester dans le budget mensuel.`,
      });
    }
  }

  // 2. Progression d'au moins 20 % par rapport au mois précédent (catégories avec un historique).
  for (const category of categories) {
    if (!category.active || category.kind !== 'depense') continue;
    const now = monthSpend(transactions, month, category.id);
    const before = monthSpend(transactions, prev, category.id);
    // Comparaison entière : 120 % = 12/10, sans erreur de flottant.
    if (before <= 0 || now * 10 < before * 12) continue;
    const rise = Math.round((now / before - 1) * 100);
    const saving = now - before;
    recs.push({
      id: `hausse-${category.id}`,
      fact: `${category.name} progresse de ${rise} % : ${formatGNF(before)} le mois dernier, ${formatGNF(now)} ce mois-ci.`,
      saving,
      action: `Revenir au niveau du mois dernier économise ${formatGNF(saving)} par mois.`,
    });
  }

  const expenses = transactions.filter((t) => !t.deletedAt && t.space === 'personnel' && t.type === 'depense');

  // 3. Dépense anormale : plus de trois fois la médiane de sa catégorie (ce mois-ci).
  for (const t of expenses) {
    if (!t.date.startsWith(month) || !t.categoryId) continue;
    const history = expenses.filter((x) => x.categoryId === t.categoryId && x.id !== t.id).map((x) => x.amount);
    if (history.length < MIN_HISTORY) continue;
    const typical = median(history);
    if (typical <= 0 || t.amount <= OUTLIER_RATIO * typical) continue;
    const name = nameOf(t.categoryId);
    const label = t.motif || name;
    recs.push({
      id: `anomalie-${t.id}`,
      fact: `Dépense inhabituelle : ${label} de ${formatGNF(t.amount)}, soit ${decimal(t.amount / typical)} fois la médiane de ${name} (${formatGNF(typical)}).`,
      saving: t.amount - typical,
      action: `Vérifier cette dépense. Si elle était exceptionnelle, l'économie est ponctuelle.`,
    });
  }

  // 4. Achat répété : même motif plus de dix fois dans le mois. Hypothèse : réduire de moitié.
  const repeats = new Map<string, { label: string; count: number; total: number }>();
  for (const t of expenses) {
    if (!t.date.startsWith(month)) continue;
    const key = motifKey(t.motif);
    if (!key) continue;
    const entry = repeats.get(key) ?? { label: t.motif, count: 0, total: 0 };
    entry.count += 1;
    entry.total += t.amount;
    repeats.set(key, entry);
  }
  for (const [key, entry] of repeats) {
    if (entry.count <= REPEAT_LIMIT) continue;
    const saving = Math.round(entry.total / 2);
    recs.push({
      id: `repete-${key}`,
      fact: `« ${entry.label} » revient ${entry.count} fois ce mois-ci, pour ${formatGNF(entry.total)} au total.`,
      saving,
      action: `Réduire de moitié ce poste économise ${formatGNF(saving)} par mois.`,
    });
  }

  return recs.sort((a, b) => b.saving - a.saving);
}
