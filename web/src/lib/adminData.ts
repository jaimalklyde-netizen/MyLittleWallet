// Mise en forme des données des comptes pour la lecture (/dev/admin) : une liste d'éléments par rubrique.
// Rien n'est masqué ni résumé : chaque élément garde tous ses champs, y compris ceux que cette version ne connaît pas.
import { formatGNF } from '../format';
import type { AccountData } from './admin';
import { SPACES } from './spaces';

type Row = Record<string, unknown>;

export interface DataItem {
  id: string;
  title: string;
  sub: string;
  value?: string;
  tone?: 'in' | 'out';
  deleted: boolean;
  fields: [label: string, value: string][];
}

export interface DataSection {
  id: string;
  label: string;
  items: DataItem[];
}

const FIELD_LABELS: Record<string, string> = {
  id: 'Identifiant', uid: 'Identifiant', type: 'Type', kind: 'Type', amount: 'Montant', motif: 'Motif', categoryId: 'Catégorie', date: 'Date', time: 'Heure',
  paymentMode: 'Paiement', note: 'Note', space: 'Espace', createdAt: 'Créé le', updatedAt: 'Modifié le', deletedAt: 'Supprimé le',
  lat: 'Latitude', lon: 'Longitude', geoAccuracy: 'Précision (m)', quantity: 'Quantité', unit: 'Unité', name: 'Nom', variant: 'Variante',
  usualPrice: 'Prix habituel', unitCost: 'Coût unitaire', active: 'Actif', productId: 'Produit (identifiant)', productName: 'Produit', unitPrice: 'Prix unitaire',
  client: 'Client', amountPaid: 'Montant payé', nature: 'Nature', totalPrice: 'Prix total', supplier: 'Fournisseur', recurring: 'Récurrent',
  personalTransactionId: 'Entrée liée', receiptJobId: 'Reçu (identifiant)', receiptStatus: 'État du reçu', receiptSentAt: 'Reçu envoyé le',
  receiptSent: 'Reçu envoyé', syncStatus: 'Synchronisation', threshold: 'Seuil (%)', triggeredAt: 'Déclenchée le', basis: 'Base', spent: 'Dépensé',
  budget: 'Budget', budgetId: 'Budget (identifiant)', month: 'Mois', label: 'Libellé', uses: 'Utilisations', corrections: 'Corrections', above: 'Au-dessus du seuil',
  text: 'Texte', role: 'Auteur', conversation: 'Conversation', motifs: 'Motifs', firstName: 'Prénom', email: 'Email des reçus', monthlyBudget: 'Budget mensuel',
  alertPercent: 'Seuil d’alerte (%)', paymentModes: 'Modes de paiement', lastPaymentMode: 'Dernier mode de paiement', typicalAmounts: 'Montants habituels',
  assistantSpeak: 'Lecture à voix haute', assistantAutoSave: 'Enregistrement sans validation', locationConsent: 'Localisation autorisée', tourDone: 'Visite terminée',
  tourHidden: 'Visite masquée', assistantNickname: 'Surnom', assistantLearned: 'Mots appris', finance: 'Finances',
};
const MONEY = new Set(['amount', 'usualPrice', 'unitCost', 'unitPrice', 'amountPaid', 'totalPrice', 'spent', 'budget', 'monthlyBudget']);
const MASHIA_LABELS: Record<string, string> = { product: 'Produit', sale: 'Vente', purchase: 'Achat', charge: 'Charge', withdrawal: 'Prélèvement' };
const ISO_MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function text(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

function number(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export function formatMoment(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
}

function formatDay(day: string): string {
  const date = new Date(`${day}T00:00:00`);
  return Number.isNaN(date.getTime()) ? day : date.toLocaleDateString('fr-FR', { dateStyle: 'medium' });
}

export function formatValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Oui' : 'Non';
  if (typeof value === 'number') return MONEY.has(key) ? formatGNF(value) : String(value);
  if (typeof value === 'string') return ISO_MOMENT.test(value) ? formatMoment(value) : value;
  if (Array.isArray(value) && value.every((item) => typeof item !== 'object')) return value.length > 0 ? value.join(', ') : '—';
  return JSON.stringify(value, null, 2);
}

function fields(row: Row, categories: Map<string, string>): DataItem['fields'] {
  return Object.entries(row)
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => [FIELD_LABELS[key] ?? key, key === 'categoryId' ? (categories.get(text(value)) ?? text(value)) : formatValue(key, value)]);
}

const join = (...parts: string[]): string => parts.filter(Boolean).join(' · ');
const byDateDesc = (a: Row, b: Row): number => sortKey(b).localeCompare(sortKey(a));

function sortKey(row: Row): string {
  return `${text(row.date) || text(row.createdAt)} ${text(row.time)} ${text(row.createdAt)}`;
}

function categoryNames(data: AccountData): Map<string, string> {
  const list = data.profile?.payload.categories;
  return new Map((Array.isArray(list) ? (list as Row[]) : []).map((category) => [text(category.id), text(category.name)]));
}

function spaceLabel(id: unknown): string {
  return SPACES.find((space) => space.id === id)?.label ?? text(id);
}

function mashiaTotal(kind: string, row: Row): number {
  if (kind === 'sale') return number(row.quantity) * number(row.unitPrice);
  if (kind === 'purchase') return number(row.totalPrice);
  return number(kind === 'product' ? row.usualPrice : row.amount);
}

export function buildSections(data: AccountData): DataSection[] {
  const names = categoryNames(data);
  const records = (store: string) => data.records.filter((record) => record.store === store);
  const recordFields = (record: AccountData['records'][number]) =>
    fields({ id: record.id, ...record.payload, updatedAt: record.updatedAt, deletedAt: record.deletedAt }, names);

  const moves = [...data.transactions].sort(byDateDesc).map((row): DataItem => {
    const category = names.get(text(row.categoryId)) ?? text(row.categoryId);
    const sign = row.type === 'entree' ? '+' : row.type === 'depense' ? '−' : '';
    return {
      id: text(row.id),
      title: text(row.motif) || category || 'Sans motif',
      sub: join(formatDay(text(row.date)), text(row.time), category, spaceLabel(row.space)),
      value: sign + formatGNF(number(row.amount)),
      tone: row.type === 'entree' ? 'in' : row.type === 'depense' ? 'out' : undefined,
      deleted: Boolean(row.deletedAt),
      fields: fields(row, names),
    };
  });

  const mashia = [...data.mashia].sort((a, b) => byDateDesc(a.row, b.row)).map(({ kind, row }): DataItem => ({
    id: text(row.id),
    title: join(MASHIA_LABELS[kind] ?? kind, text(row.productName) || text(row.name) || text(row.nature) || text(row.note)),
    sub: join(row.date ? formatDay(text(row.date)) : '', kind === 'sale' ? `${number(row.quantity)} × ${formatGNF(number(row.unitPrice))}` : '', text(row.client)),
    value: formatGNF(mashiaTotal(kind, row)),
    tone: kind === 'sale' ? 'in' : kind === 'product' ? undefined : 'out',
    deleted: Boolean(row.deletedAt),
    fields: fields(row, names),
  }));

  // Les budgets existent sous deux formes : l'enregistrement (récent) remplace l'ancienne copie de même identifiant.
  const recentBudgets = records('budget');
  const known = new Set(recentBudgets.map((record) => record.id));
  // Un budget supprimé n'a plus de contenu : sa catégorie se lit dans son identifiant (« cat:<catégorie> »).
  const budgetName = (id: string, row: Row) => {
    const categoryId = text(row.categoryId) || (id.startsWith('cat:') ? id.slice(4) : '');
    return categoryId ? (names.get(categoryId) ?? categoryId) : 'Budget mensuel';
  };
  const budgets: DataItem[] = [
    ...recentBudgets.map((record) => ({
      id: record.id, title: budgetName(record.id, record.payload), sub: `Modifié le ${formatMoment(record.updatedAt)}`,
      value: record.payload.amount === undefined ? undefined : formatGNF(number(record.payload.amount)),
      deleted: Boolean(record.deletedAt), fields: recordFields(record),
    })),
    ...data.budgets.filter((row) => !known.has(text(row.id))).map((row) => ({
      id: text(row.id), title: budgetName(text(row.id), row), sub: 'Ancienne copie', value: formatGNF(number(row.amount)), deleted: false, fields: fields(row, names),
    })),
  ];

  const settings = data.profile?.payload ?? {};
  const categories = Array.isArray(settings.categories) ? (settings.categories as Row[]) : [];
  const newest = (store: string, key: string) =>
    [...records(store)].sort((a, b) => (text(b.payload[key]) || b.updatedAt).localeCompare(text(a.payload[key]) || a.updatedAt));
  const handled = new Set(['budget', 'assistantMessage', 'budgetAlert']);

  return [
    { id: 'mouvements', label: 'Mouvements', items: moves },
    { id: 'mashia', label: 'Mashia', items: mashia },
    { id: 'budgets', label: 'Budgets', items: budgets },
    {
      id: 'alertes', label: 'Alertes',
      items: newest('budgetAlert', 'triggeredAt').map((record) => ({
        id: record.id, title: text(record.payload.label) || record.id, sub: join(text(record.payload.month), `seuil ${number(record.payload.threshold)} %`),
        value: formatGNF(number(record.payload.spent)), deleted: Boolean(record.deletedAt), fields: recordFields(record),
      })),
    },
    {
      id: 'assistant', label: 'Assistant',
      items: newest('assistantMessage', 'createdAt').map((record) => ({
        id: record.id, title: text(record.payload.text) || '—',
        sub: join(record.payload.role === 'user' ? 'Toi' : 'Assistant', formatMoment(text(record.payload.createdAt) || record.updatedAt)),
        deleted: Boolean(record.deletedAt), fields: recordFields(record),
      })),
    },
    {
      id: 'categories', label: 'Catégories',
      items: categories.map((row) => ({
        id: text(row.id), title: text(row.name), sub: join(row.active === false ? 'Archivée' : '', row.kind === 'entree' ? 'Entrée' : 'Dépense', spaceLabel(row.space ?? 'personnel')),
        deleted: false, fields: fields(row, names),
      })),
    },
    {
      id: 'reglages', label: 'Réglages',
      items: Object.entries(settings).filter(([key]) => key !== 'categories').map(([key, value]) => {
        const shown = formatValue(key, value);
        const short = shown.length <= 24 && !shown.includes('\n');
        return { id: key, title: FIELD_LABELS[key] ?? key, sub: short ? '' : 'Toucher pour lire', value: short ? shown : undefined, deleted: false, fields: [[FIELD_LABELS[key] ?? key, shown]] };
      }),
    },
    {
      id: 'autres', label: 'Autres',
      items: data.records.filter((record) => !handled.has(record.store)).map((record) => ({
        id: `${record.store}:${record.id}`, title: record.id,
        sub: join(record.store === 'lexicon' ? 'Mot appris' : record.store === 'alertState' ? 'État d’un seuil' : record.store, names.get(text(record.payload.categoryId)) ?? ''),
        deleted: Boolean(record.deletedAt), fields: recordFields(record),
      })),
    },
  ];
}

export interface SpaceTotal {
  space: string;
  label: string;
  incomes: number;
  expenses: number;
}

/** Entrées et dépenses par espace, sans les lignes supprimées ni les transferts. */
export function spaceTotals(rows: Row[]): SpaceTotal[] {
  const totals = new Map<string, SpaceTotal>();
  for (const row of rows) {
    if (row.deletedAt || (row.type !== 'entree' && row.type !== 'depense')) continue;
    const space = text(row.space) || 'personnel';
    const total = totals.get(space) ?? { space, label: spaceLabel(space), incomes: 0, expenses: 0 };
    if (row.type === 'entree') total.incomes += number(row.amount);
    else total.expenses += number(row.amount);
    totals.set(space, total);
  }
  return [...totals.values()];
}

const plain = (value: string): string => value.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').toLowerCase();

/** Recherche dans tous les champs, sans tenir compte des accents ni de la casse. « 25000 » trouve « 25 000 ». */
export function filterItems<T extends { title: string; sub: string; value?: string; fields: [string, string][] }>(items: T[], query: string): T[] {
  const wanted = plain(query.trim());
  if (!wanted) return items;
  const digits = /^[\d ]+$/.test(wanted) ? wanted.replace(/ /g, '') : '';
  return items.filter((item) => {
    const haystack = plain([item.title, item.sub, item.value ?? '', ...item.fields.map(([, value]) => value)].join(' | '));
    return haystack.includes(wanted) || (digits !== '' && haystack.replace(/ /g, '').includes(digits));
  });
}
