import { describe, expect, it } from 'vitest';
import { formatGNF } from '../format';
import { CATEGORIES, tx } from '../test/fixtures';
import { alertId, alertMessage, dueAlerts, effectiveBudgets, GLOBAL_BUDGET_ID, incomeAlertDue, monthSpend } from './budgets';

const MONTH = '2026-11';

describe('monthSpend', () => {
  it('compte seulement les dépenses personnelles non supprimées du mois', () => {
    const items = [
      tx({ type: 'depense', amount: 10_000, motif: 'riz', date: '2026-11-03', categoryId: 'cat-nourriture' }),
      tx({ type: 'entree', amount: 500_000, motif: 'salaire', date: '2026-11-01', categoryId: 'cat-salaire' }),
      tx({ type: 'depense', amount: 7_000, motif: 'soda', date: '2026-11-04', space: 'mashia' }),
      tx({ type: 'depense', amount: 4_000, motif: 'pain', date: '2026-10-30' }),
      tx({ type: 'depense', amount: 9_000, motif: 'taxi', date: '2026-11-05', deletedAt: '2026-11-06T00:00:00.000Z' }),
    ];
    expect(monthSpend(items, MONTH)).toBe(10_000);
  });

  it('filtre par catégorie', () => {
    const items = [
      tx({ type: 'depense', amount: 10_000, motif: 'riz', date: '2026-11-03', categoryId: 'cat-nourriture' }),
      tx({ type: 'depense', amount: 25_000, motif: 'essence', date: '2026-11-03', categoryId: 'cat-essence' }),
    ];
    expect(monthSpend(items, MONTH, 'cat-nourriture')).toBe(10_000);
    expect(monthSpend(items, MONTH)).toBe(35_000);
  });
});

describe('effectiveBudgets', () => {
  it('utilise le montant du profil quand la ligne globale manque', () => {
    expect(effectiveBudgets([], 500_000)).toEqual([{ id: GLOBAL_BUDGET_ID, amount: 500_000 }]);
  });

  it('préfère la ligne globale et ignore les budgets à zéro', () => {
    const rows = [
      { id: GLOBAL_BUDGET_ID, amount: 300_000 },
      { id: 'cat:cat-plaisir', categoryId: 'cat-plaisir', amount: 0 },
    ];
    expect(effectiveBudgets(rows, 500_000)).toEqual([{ id: GLOBAL_BUDGET_ID, amount: 300_000 }]);
  });
});

describe('dueAlerts', () => {
  // Budgets par catégorie : le budget mensuel global n'alerte plus (voir incomeAlertDue).
  const budgets = [{ id: 'cat:cat-nourriture', categoryId: 'cat-nourriture', amount: 100_000 }];
  const at = (spent: number) => [tx({ type: 'depense', amount: spent, motif: 'achat', date: '2026-11-10', categoryId: 'cat-nourriture' })];
  const base = { budgets, categories: CATEGORIES, month: MONTH, triggeredAt: '2026-11-10T10:00:00.000Z' };
  const idCat = 'cat:cat-nourriture';

  it('ne déclenche rien sous 80 %', () => {
    expect(dueAlerts({ ...base, transactions: at(79_999), existingIds: new Set() })).toEqual([]);
  });

  it('déclenche le seuil de 80 % exactement à 80 %', () => {
    const due = dueAlerts({ ...base, transactions: at(80_000), existingIds: new Set() });
    expect(due.map((a) => a.threshold)).toEqual([80]);
    expect(due[0].id).toBe(alertId(idCat, MONTH, 80));
  });

  it('déclenche 80 % et 100 % au dépassement', () => {
    const due = dueAlerts({ ...base, transactions: at(120_000), existingIds: new Set() });
    expect(due.map((a) => a.threshold)).toEqual([80, 100]);
  });

  it("ne recrée jamais une alerte déjà enregistrée, même si la dépense change ensuite", () => {
    const existing = new Set([alertId(idCat, MONTH, 80)]);
    expect(dueAlerts({ ...base, transactions: at(85_000), existingIds: existing }).map((a) => a.threshold)).toEqual([]);
    expect(dueAlerts({ ...base, transactions: at(120_000), existingIds: existing }).map((a) => a.threshold)).toEqual([100]);
  });

  it('ignore les budgets sans montant', () => {
    expect(dueAlerts({ ...base, budgets: [{ id: idCat, categoryId: 'cat-nourriture', amount: 0 }], transactions: at(50_000), existingIds: new Set() })).toEqual([]);
  });

  it('ne déclenche plus rien sur le budget mensuel global', () => {
    const globalOnly = [{ id: GLOBAL_BUDGET_ID, amount: 100_000 }];
    expect(dueAlerts({ ...base, budgets: globalOnly, transactions: at(120_000), existingIds: new Set() })).toEqual([]);
  });

  it('calcule un budget par catégorie séparément', () => {
    const transactions = [
      tx({ type: 'depense', amount: 9_000, motif: 'riz', date: '2026-11-10', categoryId: 'cat-nourriture' }),
      tx({ type: 'depense', amount: 50_000, motif: 'essence', date: '2026-11-10', categoryId: 'cat-essence' }),
    ];
    const due = dueAlerts({
      ...base,
      budgets: [{ id: idCat, categoryId: 'cat-nourriture', amount: 10_000 }],
      transactions,
      existingIds: new Set(),
    });
    expect(due.map((a) => [a.threshold, a.label])).toEqual([[80, 'Budget Nourriture']]);
  });
});

describe('incomeAlertDue', () => {
  const base = { month: MONTH, triggeredAt: '2026-11-10T10:00:00.000Z', existingIds: new Set<string>() };
  const money = (type: 'entree' | 'depense', amount: number, date = '2026-11-03') => tx({ type, amount, motif: 'x', date });

  it('ne fait rien sans pourcentage choisi', () => {
    expect(incomeAlertDue({ ...base, percent: undefined, transactions: [money('entree', 100_000), money('depense', 90_000)] })).toBeNull();
  });

  it("ne fait rien sans entrée du mois", () => {
    expect(incomeAlertDue({ ...base, percent: 80, transactions: [money('depense', 90_000)] })).toBeNull();
  });

  it('déclenche à 80 % des entrées, en additionnant plusieurs entrées et plusieurs dépenses', () => {
    const transactions = [
      money('entree', 300_000, '2026-11-01'),
      money('entree', 200_000, '2026-11-15'),
      money('depense', 200_000, '2026-11-02'),
      money('depense', 200_000, '2026-11-20'),
    ];
    const alert = incomeAlertDue({ ...base, percent: 80, transactions });
    expect(alert).not.toBeNull();
    expect(alert?.spent).toBe(400_000);
    expect(alert?.budget).toBe(500_000);
    expect(alert?.id).toBe(alertId('income', MONTH, 80));
  });

  it('reste silencieux sous le pourcentage', () => {
    const transactions = [money('entree', 500_000), money('depense', 399_999)];
    expect(incomeAlertDue({ ...base, percent: 80, transactions })).toBeNull();
  });

  it('ne recrée pas une alerte déjà enregistrée', () => {
    const transactions = [money('entree', 100_000), money('depense', 90_000)];
    const existingIds = new Set([alertId('income', MONTH, 80)]);
    expect(incomeAlertDue({ ...base, existingIds, percent: 80, transactions })).toBeNull();
  });

  it('ignore les entrées et dépenses hors du mois ou supprimées', () => {
    const transactions = [
      money('entree', 100_000),
      money('depense', 90_000, '2026-10-30'),
      { ...money('depense', 90_000), deletedAt: '2026-11-04T00:00:00.000Z' },
    ];
    expect(incomeAlertDue({ ...base, percent: 80, transactions })).toBeNull();
  });
});

describe('alertMessage', () => {
  it('indique le reste à dépenser à 80 %', () => {
    const text = alertMessage({ label: 'Budget mensuel', threshold: 80, spent: 200_000, budget: 500_000 });
    expect(text).toBe(`Budget mensuel atteint à 80 % : il reste ${formatGNF(300_000)}.`);
  });

  it('indique le dépassement à 100 %', () => {
    const text = alertMessage({ label: 'Budget mensuel', threshold: 100, spent: 550_000, budget: 500_000 });
    expect(text).toBe(`Budget mensuel dépassé : ${formatGNF(50_000)} au-dessus du budget.`);
  });

  it('formule les alertes sur les entrées du mois', () => {
    const text = alertMessage({ label: 'Dépenses du mois', threshold: 80, spent: 400_000, budget: 500_000, basis: 'income' });
    expect(text).toBe(`Dépenses atteintes à 80 % des entrées : ${formatGNF(400_000)} sur ${formatGNF(500_000)}.`);
  });

  it('signale les dépenses supérieures aux entrées', () => {
    const text = alertMessage({ label: 'Dépenses du mois', threshold: 80, spent: 520_000, budget: 500_000, basis: 'income' });
    expect(text).toBe(`Dépenses supérieures aux entrées du mois : ${formatGNF(520_000)} sur ${formatGNF(500_000)}.`);
  });
});
