import { db, type BudgetAlert } from '../db';
import { currentMonth } from '../format';
import { isValidEmail } from './email';
import { budgetIdFor, dueAlerts, effectiveBudgets, incomeAlertDue } from './budgets';
import { enqueueEvent } from './sync/outbox';
import { requestSync } from './sync/engine';

// Accès base des budgets et des alertes. Les calculs restent dans lib/budgets.ts.

// Enregistre un budget (global si categoryId absent). Montant 0 : budget supprimé.
// Le budget global est aussi reflété dans profile.monthlyBudget (utilisé par l'onboarding).
export async function setBudget(categoryId: string | undefined, amount: number): Promise<void> {
  const id = budgetIdFor(categoryId);
  const value = Math.max(0, Math.round(amount));
  await db.transaction('rw', [db.budgets, db.profile, db.outbox], async () => {
    if (value > 0) {
      const row = categoryId ? { id, categoryId, amount: value } : { id, amount: value };
      await db.budgets.put(row);
      await enqueueEvent('budget', 'upsert', row);
    } else {
      await db.budgets.delete(id);
      await enqueueEvent('budget', 'delete', { id });
    }
    if (categoryId === undefined) {
      await db.profile.update('me', { monthlyBudget: value > 0 ? value : undefined });
    }
  });
  void requestSync();
}

// Vérifie les seuils du mois et enregistre les alertes nouvelles. Renvoie seulement celles créées ici.
// Une alerte par budget, par mois et par seuil : l'identifiant est déterministe et la transaction évite les doublons.
// Chaque nouvelle alerte met aussi un email en file (même identifiant : le serveur ne l'envoie qu'une fois).
export async function checkBudgetAlerts(month = currentMonth()): Promise<BudgetAlert[]> {
  const due = await db.transaction(
    'rw',
    [db.transactions, db.budgets, db.budgetAlerts, db.categories, db.profile, db.outbox],
    async () => {
      const transactions = await db.transactions.toArray();
      const rows = await db.budgets.toArray();
      const categories = await db.categories.toArray();
      const profile = await db.profile.get('me');
      const existing = await db.budgetAlerts.where('month').equals(month).primaryKeys();
      const existingIds = new Set(existing as string[]);
      const triggeredAt = new Date().toISOString();
      const found = dueAlerts({
        transactions,
        budgets: effectiveBudgets(rows, profile?.monthlyBudget),
        categories,
        month,
        existingIds,
        triggeredAt,
      });
      const income = incomeAlertDue({
        transactions,
        month,
        percent: profile?.alertPercent,
        existingIds,
        triggeredAt,
      });
      if (income) found.push(income);
      if (found.length > 0) await db.budgetAlerts.bulkAdd(found);
      const address = profile?.email?.trim() ?? '';
      if (isValidEmail(address)) {
        for (const alert of found) {
          await enqueueEvent('email', 'send', {
            jobId: `alert:${alert.id}`,
            kind: 'budget_alert',
            to: address,
            alert: {
              label: alert.label,
              threshold: alert.threshold,
              spent: alert.spent,
              budget: alert.budget,
              month: alert.month,
              basis: alert.basis ?? 'budget',
            },
          });
        }
      }
      return found;
    },
  );
  if (due.length > 0) void requestSync();
  return due;
}
