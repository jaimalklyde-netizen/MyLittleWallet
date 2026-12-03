import { describe, expect, it } from 'vitest';
import type { Budget, Category, Transaction } from '../db';
import { CATEGORIES, tx } from '../test/fixtures';
import { addMonths, buildAnalysisRequest, type AnalysisInput } from './analysisRequest';
import { budgetIdFor } from './budgets';

const ACTIONS: Category = { id: 'cat-actions', name: 'Actions', kind: 'depense', active: true, space: 'investissement' };

function input(overrides: Partial<AnalysisInput> = {}): AnalysisInput {
  return { transactions: [], categories: [...CATEGORIES, ACTIONS], budgets: [], month: '2026-12', today: '2026-12-10', ...overrides };
}

const JOURNAL: Transaction[] = [
  tx({ type: 'entree', amount: 500_000, motif: 'salaire', date: '2026-12-01', categoryId: 'cat-salaire' }),
  tx({ type: 'depense', amount: 120_000, motif: 'marché du soir', date: '2026-12-03', categoryId: 'cat-nourriture' }),
  tx({ type: 'depense', amount: 80_000, motif: 'taxi', date: '2026-12-05', categoryId: 'cat-transport' }),
  tx({ type: 'depense', amount: 999_999, motif: 'achat secret', date: '2026-12-06', space: 'investissement', categoryId: 'cat-actions' }),
  tx({ type: 'depense', amount: 50_000, motif: 'annulée', date: '2026-12-07', categoryId: 'cat-plaisir', deletedAt: '2026-12-08T00:00:00.000Z' }),
  tx({ type: 'depense', amount: 200_000, motif: 'riz de novembre', date: '2026-11-15', categoryId: 'cat-nourriture' }),
  tx({ type: 'entree', amount: 400_000, motif: 'prime', date: '2026-10-01', categoryId: 'cat-salaire' }),
  tx({ type: 'depense', amount: 100_000, motif: 'premier achat', date: '2026-09-20', categoryId: 'cat-loyer' }),
];

describe('données envoyées au serveur', () => {
  it('ne porte que des totaux : ni motif, ni date précise', () => {
    const json = JSON.stringify(buildAnalysisRequest(input({ transactions: JOURNAL })));
    for (const secret of ['marché du soir', 'taxi', 'achat secret', 'riz de novembre', '2026-12-03', '2026-11-15']) {
      expect(json).not.toContain(secret);
    }
  });

  it('compte les entrées et dépenses du mois, dans l’espace personnel, hors suppressions', () => {
    const request = buildAnalysisRequest(input({ transactions: JOURNAL }));
    expect(request.incomes).toBe(500_000);
    expect(request.expenses).toBe(200_000);
  });

  it('ne retient que les postes de dépense personnels, avec le montant du mois précédent', () => {
    const request = buildAnalysisRequest(input({ transactions: JOURNAL }));
    expect(request.categories).toEqual([
      { name: 'Nourriture', amount: 120_000, previousAmount: 200_000 },
      { name: 'Transport', amount: 80_000, previousAmount: 0 },
    ]);
  });

  it('garde les mois précédents depuis le premier mouvement, les mois vides compris', () => {
    const request = buildAnalysisRequest(input({ transactions: JOURNAL }));
    expect(request.history).toEqual([
      { month: '2026-09', incomes: 0, expenses: 100_000 },
      { month: '2026-10', incomes: 400_000, expenses: 0 },
      { month: '2026-11', incomes: 0, expenses: 200_000 },
    ]);
  });

  it('limite l’historique à douze mois', () => {
    const ancient = tx({ type: 'depense', amount: 1, motif: 'ancien', date: '2020-01-01' });
    const request = buildAnalysisRequest(input({ transactions: [ancient, ...JOURNAL] }));
    expect(request.history).toHaveLength(12);
    expect(request.history[0].month).toBe('2025-12');
  });

  it('ne propose aucun historique à un nouvel utilisateur', () => {
    const request = buildAnalysisRequest(input({ transactions: [tx({ type: 'entree', amount: 1000, motif: 'x', date: '2026-12-02' })] }));
    expect(request.history).toEqual([]);
  });
});

describe('budgets et jours', () => {
  it('nomme le budget global et les budgets de poste', () => {
    const budgets: Budget[] = [{ id: budgetIdFor('cat-nourriture'), categoryId: 'cat-nourriture', amount: 150_000 }];
    const request = buildAnalysisRequest(input({ transactions: JOURNAL, budgets, monthlyBudget: 300_000 }));
    expect(request.budgets).toEqual([
      { name: 'Nourriture', amount: 150_000, kind: 'categorie' },
      { name: 'Budget mensuel', amount: 300_000, kind: 'mensuel' },
    ]);
  });

  it('compte les jours écoulés pour le mois courant, et le mois entier pour un mois passé', () => {
    expect(buildAnalysisRequest(input({ transactions: JOURNAL })).daysElapsed).toBe(10);
    expect(buildAnalysisRequest(input({ month: '2026-11', transactions: JOURNAL })).daysElapsed).toBe(30);
  });
});

describe('décalage des mois', () => {
  it('franchit la fin et le début de l’année', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
  });
});
