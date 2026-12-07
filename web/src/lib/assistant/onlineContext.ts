// Ce que l'assistant en ligne reçoit en plus de la phrase : les derniers échanges et les faits de la base locale
// (totaux, catégories et budgets, patrimoine, objectifs, dettes, récurrences, portefeuilles).
// Pas de motifs libres, pas de dates précises d'opérations, pas d'identifiants. Le serveur borne les deux champs.

import type { AssistantMessage, Budget, Category, Transaction } from '../../db';
import type { AssistTurn } from '../ai';
import { amortization, goalProgress, upcoming, walletLines, type FinanceSettings } from '../finance';
import { computeWealth } from '../wealth';

const HISTORY_TURNS = 6;
const TURN_CHARS = 400;
export const CONTEXT_CHARS = 4000;

// Derniers échanges de la conversation en cours, du plus ancien au plus récent (texte tronqué).
export function onlineHistory(messages: AssistantMessage[]): AssistTurn[] {
  return messages
    .filter((message) => (message.role === 'user' || message.role === 'assistant') && message.text.trim() !== '')
    .slice(-HISTORY_TURNS)
    .map((message) => ({ role: message.role as AssistTurn['role'], text: message.text.trim().slice(0, TURN_CHARS) }));
}

export interface FactsInput {
  transactions: Transaction[];
  categories: Category[];
  budgets: Budget[];
  finance: FinanceSettings;
  modes: string[];
  today: string;
}

// Faits du compte, en français, lisibles par le modèle. Chaque bloc est court et borné.
export function assistantFacts(input: FactsInput): string {
  const { today } = input;
  const month = today.slice(0, 7);
  const live = input.transactions.filter((t) => !t.deletedAt);
  const thisMonth = live.filter((t) => t.date.startsWith(month));
  const income = sum(thisMonth.filter((t) => t.type === 'entree'));
  const expense = sum(thisMonth.filter((t) => t.type === 'depense'));
  const lines: string[] = [];

  lines.push(`Ce mois (${month}) : entrées ${income} GNF, dépenses ${expense} GNF, solde ${income - expense} GNF.`);

  const spaces = ['personnel', 'investissement', 'epargne', 'dette'].map((space) => {
    const rows = thisMonth.filter((t) => t.space === space);
    return `${space} : ${rows.length} opération(s), entrées ${sum(rows.filter((t) => t.type === 'entree'))} GNF, sorties ${sum(rows.filter((t) => t.type === 'depense'))} GNF`;
  });
  lines.push(`Par espace : ${spaces.join(' ; ')}.`);

  // Catégories de dépenses du mois, avec budget quand il existe.
  const names = new Map(input.categories.map((c) => [c.id, c.name]));
  const budgetOf = new Map(input.budgets.filter((b) => b.categoryId).map((b) => [b.categoryId as string, b.amount]));
  const byCategory = new Map<string, number>();
  for (const t of thisMonth) {
    if (t.type !== 'depense' || !t.categoryId) continue;
    byCategory.set(t.categoryId, (byCategory.get(t.categoryId) ?? 0) + t.amount);
  }
  const top = [...byCategory.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  if (top.length > 0) {
    lines.push(
      `Plus grosses dépenses par catégorie : ${top
        .map(([id, spent]) => {
          const budget = budgetOf.get(id);
          const name = names.get(id) ?? 'sans nom';
          return budget ? `${name} ${spent} GNF sur un budget de ${budget} GNF (${Math.round((spent / budget) * 100)} %)` : `${name} ${spent} GNF`;
        })
        .join(' ; ')}.`,
    );
  }
  const overBudget = [...budgetOf.entries()].filter(([id, amount]) => (byCategory.get(id) ?? 0) >= amount * 0.8).map(([id]) => names.get(id) ?? 'sans nom');
  if (overBudget.length > 0) lines.push(`Budgets à 80 % ou plus ce mois : ${overBudget.join(', ')}.`);

  const wealth = computeWealth(live);
  lines.push(
    `Patrimoine : épargne ${wealth.savings} GNF, placements ${wealth.investments} GNF, dettes restantes ${wealth.debt} GNF, net ${wealth.net} GNF.`,
  );

  const goals = input.finance.goals ?? [];
  if (goals.length > 0) {
    let left = wealth.savings;
    lines.push(
      `Objectifs d'épargne : ${goals
        .map((g) => {
          const p = goalProgress(g, left, today);
          left = Math.max(0, left - g.target);
          return p.missing > 0
            ? `${g.name} ${p.percent} % (reste ${p.missing} GNF, ${p.perMonth} GNF par mois jusqu'à la date cible)`
            : `${g.name} atteint`;
        })
        .join(' ; ')}.`,
    );
  }

  if (wealth.debt > 0) {
    const monthly = input.finance.debtMonthly ?? 0;
    const rate = input.finance.debtRate ?? 0;
    const plan = amortization(wealth.debt, monthly, rate, today);
    lines.push(
      plan
        ? `Dette : mensualité ${monthly} GNF, taux ${rate} % par an, fin dans ${plan.rows.length} mois, intérêts totaux ${plan.totalInterest} GNF.`
        : monthly > 0
          ? `Dette : la mensualité de ${monthly} GNF ne couvre pas les intérêts (taux ${rate} %).`
          : 'Dette : pas de mensualité prévue (l’échéancier est dans l’écran Finances).',
    );
  }

  const recurring = (input.finance.recurring ?? []).filter((r) => r.active);
  if (recurring.length > 0) {
    lines.push(`Opérations récurrentes : ${recurring.map((r) => `${r.motif} ${r.amount} GNF le ${r.day} du mois`).join(' ; ')}.`);
  }
  const soon = upcoming(recurring, today).map((u) => `${u.recurrence.motif} ${u.recurrence.amount} GNF`);
  if (soon.length > 0) lines.push(`Échéances dans les 7 prochains jours : ${soon.join(', ')}.`);

  const wallets = walletLines(live, input.modes, input.finance.walletChecks);
  if (wallets.length > 0) {
    lines.push(
      `Portefeuilles : ${wallets
        .map((w) => (w.gap === undefined || w.gap === 0 ? `${w.mode} ${w.computed} GNF` : `${w.mode} calculé ${w.computed} GNF, réel déclaré ${w.real} GNF (écart ${w.gap})`))
        .join(' ; ')}.`,
    );
  }

  lines.push(
    'Écrans de l’app : Accueil (saisie), Historique, Analyse (plan du mois, conseils), Finances (récurrences, objectifs, dettes, portefeuilles), Catégories, Réglages, Mashia (ventes).',
  );

  return lines.join('\n').slice(0, CONTEXT_CHARS);
}

function sum(rows: Transaction[]): number {
  return rows.reduce((total, t) => total + t.amount, 0);
}
