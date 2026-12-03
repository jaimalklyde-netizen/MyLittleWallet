import type { Category, Transaction } from '../db';
import { formatGNF } from '../format';
import type { AnalysisReport } from '../lib/analysisReport';

// Transaction de test : valeurs par défaut sûres, surchargeables.
export function tx(overrides: Partial<Transaction> & Pick<Transaction, 'type' | 'amount' | 'motif' | 'date'>): Transaction {
  return {
    id: crypto.randomUUID(),
    time: '12:00',
    space: 'personnel',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    syncStatus: 'local',
    receiptSent: false,
    ...overrides,
  };
}

export const CATEGORIES: Category[] = [
  { id: 'cat-essence', name: 'Essence', kind: 'depense', active: true },
  { id: 'cat-loyer', name: 'Loyer', kind: 'depense', active: true },
  { id: 'cat-nourriture', name: 'Nourriture', kind: 'depense', active: true },
  { id: 'cat-plaisir', name: 'Plaisir', kind: 'depense', active: true },
  { id: 'cat-transport', name: 'Transport', kind: 'depense', active: true },
  { id: 'cat-autre', name: 'Autre', kind: 'depense', active: true },
  { id: 'cat-salaire', name: 'Salaire', kind: 'entree', active: true },
];

// Rapport d'analyse de référence (forme renvoyée par le serveur). Les montants passent par formatGNF, comme dans l'application.
export const ANALYSIS_REPORT: AnalysisReport = {
  month: '2026-12',
  monthLabel: 'décembre 2026',
  summary: `En décembre 2026, les entrées atteignent ${formatGNF(500_000)} et les dépenses ${formatGNF(200_000)}, soit un solde de ${formatGNF(300_000)}.`,
  highlights: [],
  source: 'calcul',
  descriptive: {
    incomes: 500_000,
    expenses: 200_000,
    balance: 300_000,
    savingsRate: 60,
    expenseChange: -20,
    previousMonth: '2026-11',
    previousExpenses: 250_000,
    topCategories: [
      { name: 'Nourriture', amount: 120_000, share: 60 },
      { name: 'Transport', amount: 80_000, share: 40 },
    ],
    budgets: [{ name: 'Budget mensuel', budget: 150_000, spent: 200_000, percent: 133, over: 50_000 }],
  },
  predictive: {
    daysElapsed: 10,
    daysInMonth: 31,
    closed: false,
    projectedExpenses: 620_000,
    projectedBalance: -120_000,
    trend: { months: 3, nextExpenses: 210_000, direction: 'stable' },
    reliability: 'moyenne',
  },
  prescriptive: [
    {
      fact: `Budget mensuel : ${formatGNF(200_000)} dépensés pour un budget de ${formatGNF(150_000)}, soit ${formatGNF(50_000)} de trop.`,
      saving: 50_000,
      action: `Réduire « Budget mensuel » de ${formatGNF(50_000)} d’ici la fin du mois.`,
    },
  ],
};
