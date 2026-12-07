// Relevé bancaire ou mobile money (fichier CSV) : lecture et rapprochement avec les opérations de l'application.
// Colonnes reconnues par leur en-tête : date, libellé, montant (ou débit et crédit séparés). Séparateur ; ou , ou tabulation.
import type { Transaction } from '../db';

export interface StatementRow {
  date: string; // AAAA-MM-JJ
  amount: number; // positif = entrée, négatif = sortie
  label: string;
}

const DATE_HEADERS = ['date', 'date operation', 'date opération', 'date valeur', 'jour'];
const LABEL_HEADERS = ['libelle', 'libellé', 'description', 'motif', 'details', 'détails', 'operation', 'opération', 'beneficiaire', 'bénéficiaire'];
const AMOUNT_HEADERS = ['montant', 'amount', 'somme', 'valeur'];
const DEBIT_HEADERS = ['debit', 'débit', 'sortie', 'retrait'];
const CREDIT_HEADERS = ['credit', 'crédit', 'entree', 'entrée', 'depot', 'dépôt'];

function clean(text: string): string {
  return text.trim().replace(/^"|"$/g, '').trim();
}

function plain(text: string): string {
  return clean(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function splitLine(line: string, sep: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (const char of line) {
    if (char === '"') quoted = !quoted;
    else if (char === sep && !quoted) {
      cells.push(current);
      current = '';
    } else current += char;
  }
  cells.push(current);
  return cells.map(clean);
}

function findColumn(headers: string[], names: string[]): number {
  const wanted = names.map((n) => n.normalize('NFD').replace(/[̀-ͯ]/g, ''));
  return headers.findIndex((h) => wanted.some((n) => h === n || h.startsWith(n)));
}

/** Montant écrit à la française ou à l'anglaise : « 1 234,50 », « -25000 », « 25.000 GNF ». Arrondi au franc. */
export function parseAmount(text: string): number | null {
  let t = clean(text).replace(/[^\d,.\-+]/g, '');
  if (!t || !/\d/.test(t)) return null;
  const negative = t.startsWith('-');
  t = t.replace(/[+-]/g, '');
  const lastComma = t.lastIndexOf(',');
  const lastDot = t.lastIndexOf('.');
  const decimalAt = Math.max(lastComma, lastDot);
  // Un séparateur suivi de 1 ou 2 chiffres est décimal ; sinon c'est un séparateur de milliers.
  let value: number;
  if (decimalAt >= 0 && t.length - decimalAt - 1 <= 2) {
    value = Number(`${t.slice(0, decimalAt).replace(/[.,]/g, '')}.${t.slice(decimalAt + 1)}`);
  } else {
    value = Number(t.replace(/[.,]/g, ''));
  }
  if (!Number.isFinite(value)) return null;
  return Math.round(negative ? -value : value);
}

/** Date JJ/MM/AAAA, JJ-MM-AAAA, AAAA-MM-JJ (heure ignorée). */
export function parseDate(text: string): string | null {
  const t = clean(text);
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/.exec(t);
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${year}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

export function parseStatement(text: string): StatementRow[] {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 2) throw new Error('Le relevé est vide.');
  const first = lines[0];
  const sep = [';', '\t', ','].reduce((best, s) => (first.split(s).length > first.split(best).length ? s : best), ';');
  const headers = splitLine(first, sep).map(plain);
  const dateCol = findColumn(headers, DATE_HEADERS);
  const labelCol = findColumn(headers, LABEL_HEADERS);
  const amountCol = findColumn(headers, AMOUNT_HEADERS);
  const debitCol = findColumn(headers, DEBIT_HEADERS);
  const creditCol = findColumn(headers, CREDIT_HEADERS);
  if (dateCol < 0 || (amountCol < 0 && debitCol < 0 && creditCol < 0)) {
    throw new Error('Colonnes introuvables : il faut au moins « Date » et « Montant » (ou « Débit » / « Crédit »).');
  }
  const rows: StatementRow[] = [];
  for (const line of lines.slice(1)) {
    const cells = splitLine(line, sep);
    const date = parseDate(cells[dateCol] ?? '');
    if (!date) continue;
    let amount: number | null = null;
    if (amountCol >= 0) amount = parseAmount(cells[amountCol] ?? '');
    else {
      const debit = debitCol >= 0 ? parseAmount(cells[debitCol] ?? '') : null;
      const credit = creditCol >= 0 ? parseAmount(cells[creditCol] ?? '') : null;
      if (credit) amount = Math.abs(credit);
      else if (debit) amount = -Math.abs(debit);
    }
    if (!amount) continue;
    rows.push({ date, amount, label: labelCol >= 0 ? (cells[labelCol] ?? '').slice(0, 80) : '' });
  }
  if (rows.length === 0) throw new Error('Aucune ligne lisible dans le relevé.');
  return rows;
}

export interface Reconciliation {
  matched: number;
  /** Lignes du relevé sans opération correspondante dans l'application (oublis de saisie). */
  missingInApp: StatementRow[];
  /** Opérations de l'application, sur la période du relevé, absentes du relevé (doublon ou erreur de portefeuille). */
  missingInStatement: Transaction[];
}

const DAY_MS = 86_400_000;
const TOLERANCE_DAYS = 3;

function days(a: string, b: string): number {
  return Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / DAY_MS;
}

function shift(day: string, delta: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + delta * DAY_MS).toISOString().slice(0, 10);
}

/** Associe chaque ligne du relevé à une opération du même portefeuille : même sens, même montant, à 3 jours près. */
export function reconcile(rows: StatementRow[], transactions: Transaction[], mode: string): Reconciliation {
  const dates = rows.map((r) => r.date).sort();
  // Période du relevé, élargie de la tolérance : une opération saisie 2 jours avant la première ligne reste candidate.
  const from = shift(dates[0], -TOLERANCE_DAYS);
  const to = shift(dates[dates.length - 1], TOLERANCE_DAYS);
  const pool = transactions.filter(
    (t) => !t.deletedAt && t.paymentMode === mode && t.type !== 'transfert' && t.date >= from && t.date <= to,
  );
  const used = new Set<string>();
  const missingInApp: StatementRow[] = [];
  let matched = 0;
  for (const row of rows) {
    const type = row.amount > 0 ? 'entree' : 'depense';
    const candidates = pool
      .filter((t) => !used.has(t.id) && t.type === type && t.amount === Math.abs(row.amount) && days(t.date, row.date) <= TOLERANCE_DAYS)
      .sort((a, b) => days(a.date, row.date) - days(b.date, row.date));
    if (candidates.length > 0) {
      used.add(candidates[0].id);
      matched += 1;
    } else missingInApp.push(row);
  }
  return { matched, missingInApp, missingInStatement: pool.filter((t) => !used.has(t.id)) };
}
