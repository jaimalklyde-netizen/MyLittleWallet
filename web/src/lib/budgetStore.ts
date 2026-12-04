import { db, type BudgetAlert } from '../db';
import { currentMonth } from '../format';
import { isValidEmail } from './email';
import { budgetIdFor, dueAlerts, effectiveBudgets, incomeAlertDue } from './budgets';
import { enqueueEvent } from './sync/outbox';
import { enqueueRecord } from './sync/records';
import { requestSync } from './sync/engine';

// Accès base des budgets et des alertes. Les calculs restent dans lib/budgets.ts.

// Enregistre un budget (global si categoryId absent). Montant 0 : budget supprimé.
// Le budget global est aussi reflété dans profile.monthlyBudget (utilisé par l'onboarding).
// Deux envois : l'événement « budget » (compatibilité avec les anciennes versions) et l'enregistrement
// « budget » avec sa date, qui porte la suppression sous forme de marque (deletedAt).
export async function setBudget(categoryId: string | undefined, amount: number): Promise<void> {
  const id = budgetIdFor(categoryId);
  const value = Math.max(0, Math.round(amount));
  const now = new Date().toISOString();
  await db.transaction('rw', [db.budgets, db.profile, db.outbox], async () => {
    if (value > 0) {
      const row = categoryId ? { id, categoryId, amount: value } : { id, amount: value };
      await db.budgets.put({ ...row, updatedAt: now });
      await enqueueEvent('budget', 'upsert', row);
      await enqueueRecord('budget', id, now, { categoryId: categoryId ?? null, amount: value });
    } else {
      await db.budgets.delete(id);
      await enqueueEvent('budget', 'delete', { id });
      await enqueueRecord('budget', id, now, {}, now);
    }
    if (categoryId === undefined) {
      await db.profile.update('me', { monthlyBudget: value > 0 ? value : undefined });
    }
  });
  void requestSync();
}

// Vérifie les seuils du mois. Une alerte par franchissement à la hausse : une baisse réarme le seuil.
// L'état de chaque seuil et les alertes créées s'écrivent dans la même transaction : pas de doublon, même si deux vérifications se croisent.
// Chaque nouvelle alerte met aussi un email en file, identifié par l'alerte (le serveur ne l'envoie qu'une fois).
// Renvoie seulement les alertes déclenchées ici.
export async function checkBudgetAlerts(month = currentMonth()): Promise<BudgetAlert[]> {
  const due = await db.transaction(
    'rw',
    [db.transactions, db.budgets, db.budgetAlerts, db.alertStates, db.categories, db.profile, db.outbox],
    async () => {
      const transactions = await db.transactions.toArray();
      const rows = await db.budgets.toArray();
      const categories = await db.categories.toArray();
      const profile = await db.profile.get('me');
      const previous = new Map((await db.alertStates.toArray()).map((state) => [state.key, state.above]));
      const triggeredAt = new Date().toISOString();
      const budgets = dueAlerts({
        transactions,
        budgets: effectiveBudgets(rows, profile?.monthlyBudget),
        categories,
        month,
        previous,
        triggeredAt,
      });
      const income = incomeAlertDue({
        transactions,
        month,
        percent: profile?.alertPercent,
        previous,
        triggeredAt,
      });
      const found = [...budgets.alerts, ...income.alerts];
      // Seuls les états qui changent sont réécrits et envoyés ; chacun porte la date de son changement.
      const changed = [...budgets.states, ...income.states]
        .filter((state) => previous.get(state.key) !== state.above)
        .map((state) => ({ ...state, updatedAt: triggeredAt }));
      if (changed.length > 0) await db.alertStates.bulkPut(changed);
      if (found.length > 0) await db.budgetAlerts.bulkAdd(found);
      for (const state of changed) {
        await enqueueRecord('alertState', state.key, triggeredAt, { above: state.above });
      }
      for (const alert of found) {
        await enqueueRecord('budgetAlert', alert.id, triggeredAt, { ...alert });
      }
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
