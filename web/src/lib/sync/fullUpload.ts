// Envoi complet : tout ce que l'appareil garde est mis dans la file d'envoi, même ce qui a déjà été marqué « synchronisé ».
// Sert au premier chargement après une mise à jour (données écrites avant la file d'envoi, ou avant la copie Google Sheets)
// et, une fois par jour, dès qu'il y a une connexion (syncDailyIfDue). Le serveur ignore les versions qu'il a déjà ; rien n'est écrasé par une version plus ancienne.
// Les réglages ne passent pas ici : ils gardent leur réconciliation (un appareil plus ancien ne doit pas écraser le compte).

import { db } from '../../db';
import { enqueueEvent } from './outbox';
import { enqueueRecord } from './records';

export async function queueEverything(now = new Date()): Promise<number> {
  const stamp = now.toISOString();
  let queued = 0;
  await db.transaction(
    'rw',
    [
      db.transactions,
      db.mashiaProducts,
      db.mashiaSales,
      db.mashiaPurchases,
      db.mashiaCharges,
      db.mashiaWithdrawals,
      db.budgets,
      db.budgetAlerts,
      db.alertStates,
      db.lexicon,
      db.assistantMessages,
      db.outbox,
    ],
    async () => {
      // Anciens refus : la version actuelle de chaque ligne repart ci-dessous, l'événement refusé n'a plus d'utilité.
      await db.outbox
        .where('status')
        .equals('failed')
        .filter((event) => event.entity === 'transaction' || event.entity === 'mashia')
        .delete();
      for (const row of await db.transactions.toArray()) {
        await enqueueEvent('transaction', 'update', { ...row, syncStatus: 'pending' });
        queued += 1;
      }
      const mashia = [
        ['product', await db.mashiaProducts.toArray()],
        ['sale', await db.mashiaSales.toArray()],
        ['purchase', await db.mashiaPurchases.toArray()],
        ['charge', await db.mashiaCharges.toArray()],
        ['withdrawal', await db.mashiaWithdrawals.toArray()],
      ] as const;
      for (const [kind, rows] of mashia) {
        for (const row of rows) {
          await enqueueEvent('mashia', 'upsert', { kind, row });
          queued += 1;
        }
      }
      for (const budget of await db.budgets.toArray()) {
        await enqueueRecord('budget', budget.id, budget.updatedAt ?? stamp, { categoryId: budget.categoryId ?? null, amount: budget.amount });
        queued += 1;
      }
      for (const alert of await db.budgetAlerts.toArray()) {
        await enqueueRecord('budgetAlert', alert.id, alert.triggeredAt ?? stamp, { ...alert });
        queued += 1;
      }
      for (const state of await db.alertStates.toArray()) {
        await enqueueRecord('alertState', state.key, state.updatedAt ?? stamp, { above: state.above });
        queued += 1;
      }
      for (const entry of await db.lexicon.toArray()) {
        await enqueueRecord('lexicon', entry.key, entry.updatedAt ?? stamp, {
          categoryId: entry.categoryId,
          uses: entry.uses,
          corrections: entry.corrections,
        });
        queued += 1;
      }
      for (const message of await db.assistantMessages.toArray()) {
        if (!message.uid) continue; // messages antérieurs à l'identifiant stable : pas de clé possible
        await enqueueRecord('assistantMessage', message.uid, message.createdAt, {
          uid: message.uid,
          conversation: message.conversation,
          role: message.role,
          text: message.text,
          createdAt: message.createdAt,
        });
        queued += 1;
      }
    },
  );
  return queued;
}

// Une seule fois par appareil : au premier démarrage avec cette version, tout part vers le serveur.
export async function uploadOnce(): Promise<void> {
  const profile = await db.profile.get('me');
  if (!profile || profile.fullUploadDone) return;
  await queueEverything();
  await db.profile.update('me', { fullUploadDone: true });
}

// Une fois par jour (heure locale), dès qu'il y a une connexion : tout repart vers le serveur. Renvoie true si l'envoi a eu lieu.
export async function syncDailyIfDue(now = new Date()): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  const profile = await db.profile.get('me');
  if (!profile || !profile.fullUploadDone) return false; // le premier envoi complet passe avant
  const day = localDay(now);
  if (profile.lastFullSyncDay === day) return false;
  await queueEverything(now);
  await db.profile.update('me', { lastFullSyncDay: day });
  return true;
}

function localDay(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const date = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${date}`;
}
