// Formatage des montants en francs guinéens : entiers, séparateur de milliers insécable, « GNF ».

const NBSP = ' ';

export function formatGNF(amount: number): string {
  const rounded = Math.round(amount);
  const sign = rounded < 0 ? '−' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return `${sign}${digits}${NBSP}GNF`;
}

// Date locale au format AAAA-MM-JJ (évite le décalage UTC de toISOString).
export function localDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Mois courant au format AAAA-MM.
export function currentMonth(d: Date = new Date()): string {
  return localDate(d).slice(0, 7);
}

// Libellé lisible : « 2 déc. 2026 ».
export function formatDayLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}
