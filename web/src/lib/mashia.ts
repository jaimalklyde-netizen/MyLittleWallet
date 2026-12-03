import type { MashiaCharge, MashiaSale } from '../db';

// Calculs du projet Mashia (cahier, section 12). Fonctions pures : aucune lecture de base ici.
// Formules exactes : le CA est toujours affiché en premier, le bénéfice est un résultat calculé.

export type Period = 'jour' | 'semaine' | 'mois' | 'annee' | 'perso';

export interface DateRange {
  /** Premier jour inclus, AAAA-MM-JJ. */
  from: string;
  /** Dernier jour inclus, AAAA-MM-JJ. */
  to: string;
}

export function saleTotal(sale: Pick<MashiaSale, 'quantity' | 'unitPrice'>): number {
  return sale.quantity * sale.unitPrice;
}

export function saleCost(sale: Pick<MashiaSale, 'quantity' | 'unitCost'>): number {
  return sale.quantity * sale.unitCost;
}

// Créance d'une vente : ce qui reste dû. Une vente payée en entier n'a aucune créance.
export function saleReceivable(sale: Pick<MashiaSale, 'quantity' | 'unitPrice' | 'amountPaid'>): number {
  return Math.max(0, saleTotal(sale) - sale.amountPaid);
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function isoDay(year: number, month: number, day: number): string {
  return `${year}-${pad(month)}-${pad(day)}`;
}

// Lundi de la semaine de « date » (semaine civile française).
export function weekStartOf(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const weekday = new Date(year, month - 1, day).getDay();
  const offset = weekday === 0 ? -6 : 1 - weekday;
  const monday = new Date(year, month - 1, day + offset);
  return isoDay(monday.getFullYear(), monday.getMonth() + 1, monday.getDate());
}

// Plage de dates pour une période. « today » sert pour jour, semaine, mois et année.
export function rangeFor(period: Period, today: string, custom?: DateRange): DateRange {
  const [year, month] = today.split('-').map(Number);
  if (period === 'jour') return { from: today, to: today };
  if (period === 'semaine') return { from: weekStartOf(today), to: today };
  if (period === 'mois') {
    const last = new Date(year, month, 0).getDate();
    return { from: isoDay(year, month, 1), to: isoDay(year, month, last) };
  }
  if (period === 'annee') return { from: `${year}-01-01`, to: `${year}-12-31` };
  return custom ?? { from: today, to: today };
}

function inRange(date: string, range: DateRange): boolean {
  return date >= range.from && date <= range.to;
}

export interface Summary {
  /** Chiffre d'affaires : somme de (quantité × prix unitaire réel). */
  revenue: number;
  /** Coût des ventes : somme de (quantité × coût de revient figé). */
  costOfSales: number;
  /** Marge brute = CA − coût des ventes. */
  grossMargin: number;
  /** Taux de marge brute en pourcentage (une décimale), null si pas de CA. */
  marginRate: number | null;
  /** Charges de la période. */
  charges: number;
  /** Bénéfice net de la période = marge brute − charges. */
  netProfit: number;
  /** Seuil de rentabilité = charges ÷ (marge brute ÷ CA). Null si la marge brute est nulle. */
  breakEven: number | null;
  /** Créances clients : somme des montants restant dus. */
  receivables: number;
}

export function summarize(sales: MashiaSale[], charges: MashiaCharge[], range: DateRange): Summary {
  const periodSales = sales.filter((s) => !s.deletedAt && inRange(s.date, range));
  const periodCharges = charges.filter((c) => !c.deletedAt && inRange(c.date, range));
  const revenue = periodSales.reduce((total, s) => total + saleTotal(s), 0);
  const costOfSales = periodSales.reduce((total, s) => total + saleCost(s), 0);
  const grossMargin = revenue - costOfSales;
  const chargesTotal = periodCharges.reduce((total, c) => total + c.amount, 0);
  const receivables = periodSales.reduce((total, s) => total + saleReceivable(s), 0);
  const marginRate = revenue > 0 ? Math.round((grossMargin / revenue) * 1000) / 10 : null;
  const breakEven = revenue > 0 && grossMargin > 0 ? Math.round(chargesTotal / (grossMargin / revenue)) : null;
  return {
    revenue,
    costOfSales,
    grossMargin,
    marginRate,
    charges: chargesTotal,
    netProfit: grossMargin - chargesTotal,
    breakEven,
    receivables,
  };
}

export interface ProductRow {
  productId: string;
  name: string;
  revenue: number;
  grossMargin: number;
  volume: number;
}

// Produits classés par CA (par défaut), marge brute ou volume.
export function productRanking(
  sales: MashiaSale[],
  range: DateRange,
  by: 'revenue' | 'margin' | 'volume' = 'revenue',
): ProductRow[] {
  const rows = new Map<string, ProductRow>();
  for (const sale of sales) {
    if (sale.deletedAt || !inRange(sale.date, range)) continue;
    const row = rows.get(sale.productId) ?? { productId: sale.productId, name: sale.productName, revenue: 0, grossMargin: 0, volume: 0 };
    row.revenue += saleTotal(sale);
    row.grossMargin += saleTotal(sale) - saleCost(sale);
    row.volume += sale.quantity;
    rows.set(sale.productId, row);
  }
  const key = by === 'revenue' ? 'revenue' : by === 'margin' ? 'grossMargin' : 'volume';
  return [...rows.values()].sort((a, b) => b[key] - a[key] || a.name.localeCompare(b.name));
}

export interface ClientRow {
  name: string;
  revenue: number;
  receivables: number;
}

// Clients classés par CA. Les ventes sans nom de client forment la ligne « Client non précisé ».
export function clientRanking(sales: MashiaSale[], range: DateRange): ClientRow[] {
  const rows = new Map<string, ClientRow>();
  for (const sale of sales) {
    if (sale.deletedAt || !inRange(sale.date, range)) continue;
    const name = sale.client?.trim() || 'Client non précisé';
    const row = rows.get(name) ?? { name, revenue: 0, receivables: 0 };
    row.revenue += saleTotal(sale);
    row.receivables += saleReceivable(sale);
    rows.set(name, row);
  }
  return [...rows.values()].sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name));
}

// Charges classées par nature, pour l'anneau de répartition.
export function chargesByNature(charges: MashiaCharge[], range: DateRange): { nature: string; amount: number }[] {
  const totals = new Map<string, number>();
  for (const charge of charges) {
    if (charge.deletedAt || !inRange(charge.date, range)) continue;
    totals.set(charge.nature, (totals.get(charge.nature) ?? 0) + charge.amount);
  }
  return [...totals.entries()].map(([nature, amount]) => ({ nature, amount })).sort((a, b) => b.amount - a.amount);
}

export interface WeekBucket {
  /** Lundi de la semaine, AAAA-MM-JJ. */
  weekStart: string;
  revenue: number;
}

// CA par semaine (lundi à dimanche), dans l'ordre chronologique.
export function revenueByWeek(sales: MashiaSale[], range: DateRange): WeekBucket[] {
  const buckets = new Map<string, number>();
  for (const sale of sales) {
    if (sale.deletedAt || !inRange(sale.date, range)) continue;
    const start = weekStartOf(sale.date);
    buckets.set(start, (buckets.get(start) ?? 0) + saleTotal(sale));
  }
  return [...buckets.entries()]
    .map(([weekStart, revenue]) => ({ weekStart, revenue }))
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart));
}
