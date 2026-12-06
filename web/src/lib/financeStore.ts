// Écritures des finances avancées : réglages (profil, synchronisés) et occurrences des opérations récurrentes.
import { db } from '../db';
import { localDate } from '../format';
import { dueOccurrences, type FinanceSettings } from './finance';
import { requestSync } from './sync/engine';
import { createTransaction } from './transactions';

export async function updateFinance(change: (current: FinanceSettings) => FinanceSettings): Promise<void> {
  const profile = await db.profile.get('me');
  await db.profile.update('me', { finance: change(profile?.finance ?? {}) });
  void requestSync();
}

/** Crée les opérations récurrentes échues qui manquent. Renvoie leur nombre. */
export async function applyRecurring(today = localDate()): Promise<number> {
  const recurring = (await db.profile.get('me'))?.finance?.recurring ?? [];
  if (recurring.length === 0) return 0;
  const candidates = dueOccurrences(recurring, today, new Set());
  const present = await db.transactions.bulkGet(candidates.map((c) => c.id));
  const existing = new Set(present.filter(Boolean).map((t) => t!.id));
  let created = 0;
  for (const occurrence of dueOccurrences(recurring, today, existing)) {
    const r = occurrence.recurrence;
    await createTransaction({
      id: occurrence.id,
      type: r.type,
      amount: r.amount,
      motif: r.motif,
      categoryId: r.categoryId,
      date: occurrence.date,
      space: r.space,
      paymentMode: r.paymentMode,
      note: 'Opération récurrente',
    });
    created += 1;
  }
  return created;
}
