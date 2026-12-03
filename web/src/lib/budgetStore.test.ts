import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { currentMonth, localDate } from '../format';
import { checkBudgetAlerts, setBudget } from './budgetStore';
import { createTransaction } from './transactions';

beforeEach(async () => {
  await db.transactions.clear();
  await db.budgets.clear();
  await db.budgetAlerts.clear();
  await db.outbox.clear();
  await db.profile.clear();
  await db.profile.put({
    id: 'me',
    email: 'achats@exemple.com',
    paymentModes: [],
    onboardingDone: true,
    typicalAmounts: {},
    createdAt: new Date().toISOString(),
  });
});

const emailEvents = () => db.outbox.filter((event) => event.entity === 'email').toArray();

describe('alertes de budget et emails', () => {
  it('met un seul email en file pour une alerte, même après deux vérifications', async () => {
    await setBudget(undefined, 100000);
    await createTransaction({ type: 'depense', amount: 90000, motif: 'riz', categoryId: 'cat-nourriture', date: localDate() });

    const first = await checkBudgetAlerts(currentMonth());
    const second = await checkBudgetAlerts(currentMonth());

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(0);
    const emails = await emailEvents();
    expect(emails).toHaveLength(1);
    expect(emails[0].payload).toMatchObject({
      jobId: `alert:${first[0].id}`,
      kind: 'budget_alert',
      to: 'achats@exemple.com',
    });
  });

  it('crée l’alerte mais n’envoie pas d’email sans adresse valide', async () => {
    await db.profile.update('me', { email: 'pas-une-adresse' });
    await setBudget(undefined, 100000);
    await createTransaction({ type: 'depense', amount: 90000, motif: 'riz', categoryId: 'cat-nourriture', date: localDate() });

    const due = await checkBudgetAlerts(currentMonth());

    expect(due).toHaveLength(1);
    expect(await emailEvents()).toHaveLength(0);
  });
});
