import { describe, expect, it } from 'vitest';
import { formatGNF } from '../format';
import { CATEGORIES, tx } from '../test/fixtures';
import { alertId, alertMessage, crossingId, dueAlerts, effectiveBudgets, GLOBAL_BUDGET_ID, incomeAlertDue, monthSpend } from './budgets';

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
  const base = { budgets, categories: CATEGORIES, month: MONTH, triggeredAt: '2026-11-10T10:00:00.000Z', previous: new Map<string, boolean>() };
  const idCat = 'cat:cat-nourriture';
  const key80 = alertId(idCat, MONTH, 80);
  const key100 = alertId(idCat, MONTH, 100);

  it('ne déclenche rien sous 80 %', () => {
    const outcome = dueAlerts({ ...base, transactions: at(79_999) });
    expect(outcome.alerts).toEqual([]);
    expect(outcome.states).toEqual(
      expect.arrayContaining([
        { key: key80, above: false },
        { key: key100, above: false },
      ]),
    );
  });

  it('déclenche le seuil de 80 % exactement à 80 %', () => {
    const { alerts } = dueAlerts({ ...base, transactions: at(80_000) });
    expect(alerts.map((a) => a.threshold)).toEqual([80]);
    expect(alerts[0].id).toBe(crossingId(key80, base.triggeredAt));
  });

  it('déclenche 80 % et 100 % au dépassement', () => {
    const { alerts } = dueAlerts({ ...base, transactions: at(120_000) });
    expect(alerts.map((a) => a.threshold)).toEqual([80, 100]);
  });

  it('ne redéclenche pas tant que le seuil reste dépassé', () => {
    const previous = new Map([[key80, true]]);
    const { alerts, states } = dueAlerts({ ...base, previous, transactions: at(85_000) });
    expect(alerts.map((a) => a.threshold)).toEqual([]);
    expect(states).toEqual(expect.arrayContaining([{ key: key80, above: true }]));
  });

  it('redéclenche après une baisse sous le seuil, puis une nouvelle remontée', () => {
    // Vérification 1 : 85 % → alerte à 80 %.
    const first = dueAlerts({ ...base, transactions: at(85_000) });
    expect(first.alerts.map((a) => a.threshold)).toEqual([80]);

    // Vérification 2 : une dépense supprimée ramène à 70 % : le seuil est réarmé, sans alerte.
    const dip = dueAlerts({
      ...base,
      previous: new Map(first.states.map((s) => [s.key, s.above])),
      transactions: at(70_000),
      triggeredAt: '2026-11-11T10:00:00.000Z',
    });
    expect(dip.alerts).toEqual([]);
    const afterDip = new Map(dip.states.map((s) => [s.key, s.above]));
    expect(afterDip.get(key80)).toBe(false);

    // Vérification 3 : de nouveau 85 % : nouvelle alerte, avec un identifiant distinct de la première.
    const again = dueAlerts({
      ...base,
      previous: afterDip,
      transactions: at(85_000),
      triggeredAt: '2026-11-12T10:00:00.000Z',
    });
    expect(again.alerts.map((a) => a.threshold)).toEqual([80]);
    expect(again.alerts[0].id).not.toBe(first.alerts[0].id);
  });

  it('ignore les budgets sans montant', () => {
    const zero = [{ id: idCat, categoryId: 'cat-nourriture', amount: 0 }];
    expect(dueAlerts({ ...base, budgets: zero, transactions: at(50_000) }).alerts).toEqual([]);
  });

  it('ne déclenche plus rien sur le budget mensuel global', () => {
    const globalOnly = [{ id: GLOBAL_BUDGET_ID, amount: 100_000 }];
    expect(dueAlerts({ ...base, budgets: globalOnly, transactions: at(120_000) }).alerts).toEqual([]);
  });

  it('calcule un budget par catégorie séparément', () => {
    const transactions = [
      tx({ type: 'depense', amount: 9_000, motif: 'riz', date: '2026-11-10', categoryId: 'cat-nourriture' }),
      tx({ type: 'depense', amount: 50_000, motif: 'essence', date: '2026-11-10', categoryId: 'cat-essence' }),
    ];
    const { alerts } = dueAlerts({ ...base, budgets: [{ id: idCat, categoryId: 'cat-nourriture', amount: 10_000 }], transactions });
    expect(alerts.map((a) => [a.threshold, a.label])).toEqual([[80, 'Budget Nourriture']]);
  });
});

describe('incomeAlertDue', () => {
  const base = { month: MONTH, triggeredAt: '2026-11-10T10:00:00.000Z', previous: new Map<string, boolean>() };
  const money = (type: 'entree' | 'depense', amount: number, date = '2026-11-03') => tx({ type, amount, motif: 'x', date });

  it('ne fait rien sans pourcentage choisi', () => {
    const transactions = [money('entree', 100_000), money('depense', 90_000)];
    expect(incomeAlertDue({ ...base, percent: undefined, transactions })).toEqual({ alerts: [], states: [] });
  });

  it('ne fait rien sans entrée du mois', () => {
    expect(incomeAlertDue({ ...base, percent: 80, transactions: [money('depense', 90_000)] })).toEqual({ alerts: [], states: [] });
  });

  it('déclenche à 80 % des entrées, en additionnant plusieurs entrées et plusieurs dépenses', () => {
    const transactions = [
      money('entree', 300_000, '2026-11-01'),
      money('entree', 200_000, '2026-11-15'),
      money('depense', 200_000, '2026-11-02'),
      money('depense', 200_000, '2026-11-20'),
    ];
    const { alerts } = incomeAlertDue({ ...base, percent: 80, transactions });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ spent: 400_000, budget: 500_000, basis: 'income' });
    expect(alerts[0].id).toBe(crossingId(alertId('income', MONTH, 80), base.triggeredAt));
  });

  it('reste silencieux sous le pourcentage', () => {
    const transactions = [money('entree', 500_000), money('depense', 399_999)];
    expect(incomeAlertDue({ ...base, percent: 80, transactions }).alerts).toEqual([]);
  });

  it('ne redéclenche pas tant que le seuil reste dépassé', () => {
    const transactions = [money('entree', 100_000), money('depense', 90_000)];
    const previous = new Map([[alertId('income', MONTH, 80), true]]);
    expect(incomeAlertDue({ ...base, previous, percent: 80, transactions }).alerts).toEqual([]);
  });

  it('ignore les entrées et dépenses hors du mois ou supprimées', () => {
    const transactions = [
      money('entree', 100_000),
      money('depense', 90_000, '2026-10-30'),
      { ...money('depense', 90_000), deletedAt: '2026-11-04T00:00:00.000Z' },
    ];
    expect(incomeAlertDue({ ...base, percent: 80, transactions }).alerts).toEqual([]);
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
