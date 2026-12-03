import type { Transaction } from '../db';
import { localDate } from '../format';
import { editDistance, motifKey } from './normalize';
import { daysBetween } from './stats';

// Analyse de la période : plus grosses dépenses, motifs regroupés, semaine, jours de la semaine (cahier, section 9).

export type Range = 'd30' | 'd90' | 'm12';

export const RANGES: { value: Range; label: string }[] = [
  { value: 'd30', label: '30 jours' },
  { value: 'd90', label: '90 jours' },
  { value: 'm12', label: '12 mois' },
];

export const WEEKDAY_LABELS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

// Premier jour de la période « 12 mois » : le 1er du mois, onze mois avant le mois courant.
export function monthRangeStart(today: string): string {
  const [year, month] = today.split('-').map(Number);
  return localDate(new Date(year, month - 1 - 11, 1));
}

export function inRange(date: string, range: Range, today: string): boolean {
  if (date > today) return false;
  if (range === 'm12') return date >= monthRangeStart(today);
  return daysBetween(date, today) <= (range === 'd30' ? 29 : 89);
}

// Lundi de la semaine de la date donnée (AAAA-MM-JJ).
export function weekStart(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const offset = (new Date(year, month - 1, day).getDay() + 6) % 7;
  return localDate(new Date(year, month - 1, day - offset));
}

// Dépenses de l'espace personnel sur la période.
export function expensesInRange(transactions: Transaction[], range: Range, today: string): Transaction[] {
  return transactions.filter(
    (t) => !t.deletedAt && t.space === 'personnel' && t.type === 'depense' && inRange(t.date, range, today),
  );
}

// Somme des dépenses personnelles entre deux dates incluses (AAAA-MM-JJ).
export function expensesBetween(transactions: Transaction[], from: string, to: string): number {
  return transactions
    .filter((t) => !t.deletedAt && t.space === 'personnel' && t.type === 'depense' && t.date >= from && t.date <= to)
    .reduce((sum, t) => sum + t.amount, 0);
}

// Dépenses par jour de la semaine sur le mois : index 0 = lundi.
export function spendingByWeekday(transactions: Transaction[], month: string): number[] {
  const totals = new Array<number>(7).fill(0);
  for (const t of transactions) {
    if (t.deletedAt || t.space !== 'personnel' || t.type !== 'depense' || !t.date.startsWith(month)) continue;
    const [year, m, d] = t.date.split('-').map(Number);
    totals[(new Date(year, m - 1, d).getDay() + 6) % 7] += t.amount;
  }
  return totals;
}

// Solde cumulé (entrées moins dépenses) jour après jour : index 0 = 1er du mois.
export function cumulativeBalance(transactions: Transaction[], month: string, days: number): number[] {
  const daily = new Array<number>(days).fill(0);
  for (const t of transactions) {
    if (t.deletedAt || t.space !== 'personnel' || !t.date.startsWith(month)) continue;
    const day = Number(t.date.slice(8, 10));
    if (day < 1 || day > days) continue;
    daily[day - 1] += t.type === 'entree' ? t.amount : t.type === 'depense' ? -t.amount : 0;
  }
  let running = 0;
  return daily.map((value) => (running += value));
}

// Taux d'épargne : part des entrées non dépensées. Null sans entrée (pas de taux à calculer).
export function savingsRate(incomes: number, expenses: number): number | null {
  if (incomes <= 0) return null;
  return (incomes - expenses) / incomes;
}

export interface MotifTotal {
  key: string;
  label: string;
  amount: number;
  count: number;
  share: number;
}

// Motifs regroupés : même motif normalisé, ou deux mots de plus de 4 lettres à une faute près.
export function topMotifs(items: Transaction[], limit: number): MotifTotal[] {
  const clusters: { key: string; label: string; amount: number; count: number }[] = [];
  for (const t of items) {
    const key = motifKey(t.motif);
    const found = clusters.find(
      (c) => c.key === key || (key.length > 4 && c.key.length > 4 && editDistance(c.key, key) <= 1),
    );
    if (found) {
      found.amount += t.amount;
      found.count += 1;
    } else {
      clusters.push({ key, label: t.motif || 'Sans motif', amount: t.amount, count: 1 });
    }
  }
  const total = clusters.reduce((sum, c) => sum + c.amount, 0);
  return clusters
    .sort((a, b) => b.amount - a.amount)
    .slice(0, limit)
    .map((c) => ({ ...c, share: total === 0 ? 0 : c.amount / total }));
}
