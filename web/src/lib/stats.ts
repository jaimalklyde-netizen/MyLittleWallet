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
