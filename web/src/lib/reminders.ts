// Rappels de l'application Android, programmés sur le téléphone : ils arrivent hors ligne et application fermée.
// Mêmes règles que le serveur (api/app/reminders.py), qui continue d'envoyer les emails et le push des navigateurs.
import { LocalNotifications } from '@capacitor/local-notifications';
import { db, type Profile } from '../db';
import { GLOBAL_BUDGET_ID } from './budgets';
import { upcoming } from './finance';
import { formatGNF, localDate } from '../format';
import { hasNative } from './native';

export interface PlannedReminder {
  id: number;
  title: string;
  body: string;
  at: Date;
}

const DAY = 24 * 3_600_000;
const INACTIVITY_ID = 1_000;
const DUE_ID = 2_000;
const PROFILE_ID = 3_000;
const RANGE = [INACTIVITY_ID, PROFILE_ID + 100] as const;
const INACTIVITY_DAYS = 7;
const DUE_DAYS = 31;

export function planReminders(
  profile: Pick<Profile, 'finance' | 'monthlyBudget' | 'alertPercent'>,
  lastEntryAt: string | undefined,
  hasGlobalBudget: boolean,
  now: Date,
): PlannedReminder[] {
  const plan: PlannedReminder[] = [];

  // Aucune saisie : 24 heures après la dernière, puis une fois par jour pendant une semaine.
  const last = lastEntryAt ? new Date(lastEntryAt).getTime() : now.getTime();
  for (let day = 1; plan.length < INACTIVITY_DAYS; day += 1) {
    const at = new Date(last + day * DAY);
    if (at <= now) continue;
    plan.push({ id: INACTIVITY_ID + plan.length, title: 'MyLittleWallet', body: 'Aucune saisie depuis 24 heures. Ajoute tes mouvements du jour.', at });
  }

  // Opérations récurrentes : la veille à 9 h, une seule notification par jour.
  const byDate = new Map<string, string[]>();
  for (const { recurrence, date } of upcoming(profile.finance?.recurring ?? [], localDate(now), DUE_DAYS)) {
    byDate.set(date, [...(byDate.get(date) ?? []), `${recurrence.motif} (${formatGNF(recurrence.amount)})`]);
  }
  let index = 0;
  for (const [date, items] of byDate) {
    const at = new Date(`${date}T09:00:00`);
    at.setDate(at.getDate() - 1);
    if (at > now) plan.push({ id: DUE_ID + index, title: 'Échéance demain', body: items.join(', '), at });
    index += 1;
  }

  // Profil incomplet : le lundi suivant à 10 h.
  const missing = [
    ...(hasGlobalBudget || (profile.monthlyBudget ?? 0) > 0 ? [] : ['Budget mensuel']),
    ...(profile.alertPercent === undefined ? ['Seuil d’alerte des dépenses'] : []),
  ];
  if (missing.length > 0) {
    const at = new Date(now);
    at.setDate(at.getDate() + ((8 - at.getDay()) % 7 || 7));
    at.setHours(10, 0, 0, 0);
    plan.push({ id: PROFILE_ID, title: 'Complète ton profil', body: `À régler : ${missing.join(', ')}.`, at });
  }
  return plan;
}

async function reschedule(): Promise<void> {
  const profile = await db.profile.get('me');
  const pending = (await LocalNotifications.getPending()).notifications.filter((n) => n.id >= RANGE[0] && n.id < RANGE[1]);
  if (pending.length > 0) await LocalNotifications.cancel({ notifications: pending.map(({ id }) => ({ id })) });
  if (!profile?.sessionToken || (await LocalNotifications.checkPermissions()).display !== 'granted') return;
  // Dernière saisie, tous espaces confondus.
  const rows = [...(await db.transactions.toArray()), ...(await db.mashiaSales.toArray()), ...(await db.mashiaPurchases.toArray()), ...(await db.mashiaCharges.toArray())];
  const latest = rows.reduce<string | undefined>((max, row) => (max === undefined || row.updatedAt > max ? row.updatedAt : max), undefined);
  const budget = await db.budgets.get(GLOBAL_BUDGET_ID);
  const plan = planReminders(profile, latest, (budget?.amount ?? 0) > 0, new Date());
  await LocalNotifications.schedule({
    notifications: plan.map(({ id, title, body, at }) => ({
      id,
      title,
      body,
      largeBody: body,
      // Alarme approximative : pas besoin de la permission « Alarmes et rappels ».
      isExactNotification: false,
      schedule: { at, allowWhileIdle: true },
    })),
  });
}

let queue: Promise<void> = Promise.resolve();

// Recalcule tous les rappels, l'un après l'autre. Sans effet dans un navigateur.
export function refreshReminders(): Promise<void> {
  if (!hasNative('LocalNotifications')) return Promise.resolve();
  queue = queue.then(reschedule).catch(() => undefined);
  return queue;
}
