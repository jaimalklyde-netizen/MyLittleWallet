import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { currentMonth, localDate } from '../format';
import { checkBudgetAlerts } from './budgetStore';
import { createTransaction, restoreTransaction, softDeleteTransaction } from './transactions';

beforeEach(async () => {
  await db.transactions.clear();
  await db.budgets.clear();
  await db.budgetAlerts.clear();
  await db.alertStates.clear();
  await db.outbox.clear();
  await db.profile.clear();
  await db.profile.put({
    id: 'me',
    email: 'achats@exemple.com',
    paymentModes: [],
    onboardingDone: true,
    typicalAmounts: {},
    alertPercent: 80,
    createdAt: new Date().toISOString(),
  });
});

const emailEvents = () => db.outbox.filter((event) => event.entity === 'email').toArray();

describe('alertes de dépenses sur les entrées', () => {
  it('met un seul email en file pour une alerte, même après deux vérifications', async () => {
    await createTransaction({ type: 'entree', amount: 100000, motif: 'salaire', date: localDate() });
    await createTransaction({ type: 'depense', amount: 90000, motif: 'riz', categoryId: 'cat-nourriture', date: localDate() });

    const first = await checkBudgetAlerts(currentMonth());
    const second = await checkBudgetAlerts(currentMonth());

    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ basis: 'income', threshold: 80, spent: 90000, budget: 100000 });
    expect(second).toHaveLength(0);
    const emails = await emailEvents();
    expect(emails).toHaveLength(1);
    expect(emails[0].payload).toMatchObject({
      jobId: `alert:${first[0].id}`,
      kind: 'budget_alert',
      to: 'achats@exemple.com',
      alert: { basis: 'income', threshold: 80 },
    });
  });

  it('additionne plusieurs entrées et plusieurs dépenses du mois', async () => {
    await createTransaction({ type: 'entree', amount: 60000, motif: 'vente 1', date: localDate() });
    await createTransaction({ type: 'entree', amount: 40000, motif: 'vente 2', date: localDate() });
    await createTransaction({ type: 'depense', amount: 50000, motif: 'achat 1', date: localDate() });
    expect(await checkBudgetAlerts(currentMonth())).toHaveLength(0);
    await createTransaction({ type: 'depense', amount: 50000, motif: 'achat 2', date: localDate() });
    expect(await checkBudgetAlerts(currentMonth())).toHaveLength(1);
  });

  it('ne crée rien sans pourcentage choisi', async () => {
    await db.profile.update('me', { alertPercent: undefined });
    await createTransaction({ type: 'entree', amount: 100000, motif: 'salaire', date: localDate() });
    await createTransaction({ type: 'depense', amount: 99000, motif: 'riz', categoryId: 'cat-nourriture', date: localDate() });
    expect(await checkBudgetAlerts(currentMonth())).toHaveLength(0);
  });

  it('redéclenche après une baisse sous le seuil : une alerte et un email de plus, identifiés à part', async () => {
    await createTransaction({ type: 'entree', amount: 100000, motif: 'salaire', date: localDate() });
    await createTransaction({ type: 'depense', amount: 90000, motif: 'riz', categoryId: 'cat-nourriture', date: localDate() });
    const riz = await db.transactions.filter((t) => t.motif === 'riz').first();
    const id = riz?.id ?? '';
    expect(id).not.toBe('');

    expect(await checkBudgetAlerts(currentMonth())).toHaveLength(1);
    await softDeleteTransaction(id);
    expect(await checkBudgetAlerts(currentMonth())).toHaveLength(0);
    await restoreTransaction(id);
    expect(await checkBudgetAlerts(currentMonth())).toHaveLength(1);

    const emails = await emailEvents();
    expect(emails).toHaveLength(2);
    const jobIds = emails.map((event) => (event.payload as { jobId: string }).jobId);
    expect(new Set(jobIds).size).toBe(2);
  });

  it('crée l’alerte mais n’envoie pas d’email sans adresse valide', async () => {
    await db.profile.update('me', { email: 'pas-une-adresse' });
    await createTransaction({ type: 'entree', amount: 100000, motif: 'salaire', date: localDate() });
    await createTransaction({ type: 'depense', amount: 90000, motif: 'riz', categoryId: 'cat-nourriture', date: localDate() });

    const due = await checkBudgetAlerts(currentMonth());

    expect(due).toHaveLength(1);
    expect(await emailEvents()).toHaveLength(0);
  });
});
