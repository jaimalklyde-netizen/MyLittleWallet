import type { Category, Transaction, TxType } from '../db';

// Statistiques locales (sans réseau). Toutes les fonctions reçoivent des transactions déjà chargées.

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

// Jours entre deux dates AAAA-MM-JJ (to - from). Positif si from est antérieur à to.
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00`);
  const b = Date.parse(`${to}T00:00:00`);
  return Math.round((b - a) / 86_400_000);
}

export function activeTransactions(items: Transaction[], space: 'personnel' | 'mashia' = 'personnel'): Transaction[] {
  return items.filter((t) => !t.deletedAt && t.space === space);
}

export function inMonth(items: Transaction[], month: string): Transaction[] {
  return items.filter((t) => t.date.startsWith(month));
}

export function sumByType(items: Transaction[], type: TxType): number {
  return items.filter((t) => t.type === type).reduce((total, t) => total + t.amount, 0);
}

export interface CategoryShare {
  categoryId: string;
  name: string;
  amount: number;
  share: number;
}

// Répartition des dépenses par catégorie, du plus gros au plus petit poste.
export function spendingByCategory(items: Transaction[], categories: Category[]): CategoryShare[] {
  const names = new Map(categories.map((c) => [c.id, c.name]));
  const totals = new Map<string, number>();
  for (const t of items) {
    if (t.type !== 'depense') continue;
    const key = t.categoryId ?? 'cat-autre';
    totals.set(key, (totals.get(key) ?? 0) + t.amount);
  }
  const grand = [...totals.values()].reduce((a, b) => a + b, 0);
  return [...totals.entries()]
    .map(([categoryId, amount]) => ({
      categoryId,
      name: names.get(categoryId) ?? 'Autre',
      amount,
      share: grand === 0 ? 0 : amount / grand,
    }))
    .sort((a, b) => b.amount - a.amount);
}

// Dépenses de chaque jour du mois (index 0 = 1er du mois).
export function spendingByDay(items: Transaction[], month: string): number[] {
  const [year, m] = month.split('-').map(Number);
  const days = new Date(year, m, 0).getDate();
  const perDay = new Array<number>(days).fill(0);
  for (const t of items) {
    if (t.type !== 'depense' || !t.date.startsWith(month)) continue;
    const day = Number(t.date.slice(8, 10));
    if (day >= 1 && day <= days) perDay[day - 1] += t.amount;
  }
  return perDay;
}

export const WEEKDAY_LABELS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'] as const;

// Lundi = 0 … dimanche = 6.
function weekdayIndex(date: Date): number {
  return (date.getDay() + 6) % 7;
}

// Dépenses du mois par jour de la semaine, et moyenne par occurrence de ce jour (jours écoulés seulement si upToDay est donné).
export function spendingByWeekday(items: Transaction[], month: string, upToDay?: number): { totals: number[]; averages: number[] } {
  const [year, m] = month.split('-').map(Number);
  const days = new Date(year, m, 0).getDate();
  const last = Math.min(days, upToDay ?? days);
  const occurrences = new Array<number>(7).fill(0);
  for (let day = 1; day <= last; day += 1) occurrences[weekdayIndex(new Date(year, m - 1, day))] += 1;
  const totals = new Array<number>(7).fill(0);
  for (const t of items) {
    if (t.type !== 'depense' || !t.date.startsWith(month)) continue;
    const day = Number(t.date.slice(8, 10));
    if (day < 1 || day > last) continue;
    totals[weekdayIndex(new Date(year, m - 1, day))] += t.amount;
  }
  const averages = totals.map((total, index) => (occurrences[index] > 0 ? total / occurrences[index] : 0));
  return { totals, averages };
}
