// Sauvegarde Excel de tout ce que l'appareil garde : une feuille par tableau. Les lignes supprimées restent (marquées).
// Le jeton de session et l'état de synchronisation ne sont jamais écrits. Calcul local, aucun envoi.

import { db, type Profile } from '../db';
import { localDate } from '../format';
import { buildWorkbook, type Cell, type SheetData } from './xlsx';

export const BACKUP_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// Réglages recopiés dans la feuille « Réglages » (liste blanche : pas de jeton, pas de clés techniques).
const PROFILE_FIELDS: (keyof Profile)[] = [
  'firstName',
  'accountEmail',
  'email',
  'monthlyBudget',
  'alertPercent',
  'paymentModes',
  'lastPaymentMode',
  'typicalAmounts',
  'assistantNickname',
  'assistantSpeak',
  'assistantLearned',
  'locationConsent',
  'createdAt',
];

// Libellés lisibles des colonnes courantes ; les autres gardent leur nom technique.
const LABELS: Record<string, string> = {
  id: 'Identifiant',
  type: 'Type',
  amount: 'Montant (GNF)',
  motif: 'Motif',
  categoryId: 'Identifiant catégorie',
  categorie: 'Catégorie',
  date: 'Date',
  time: 'Heure',
  paymentMode: 'Mode de paiement',
  note: 'Note',
  space: 'Espace',
  quantity: 'Quantité',
  unit: 'Unité',
  name: 'Nom',
  kind: 'Nature',
  active: 'Actif',
  createdAt: 'Créé le',
  updatedAt: 'Modifié le',
  deletedAt: 'Supprimé le',
  lat: 'Latitude',
  lon: 'Longitude',
  geoAccuracy: 'Précision (m)',
  uses: 'Utilisations',
  corrections: 'Corrections',
  amountPaid: 'Montant payé',
  unitPrice: 'Prix unitaire',
  unitCost: 'Coût unitaire',
  usualPrice: 'Prix habituel',
  totalPrice: 'Prix total',
  productId: 'Identifiant produit',
  productName: 'Produit',
  client: 'Client',
  supplier: 'Fournisseur',
  nature: 'Nature',
  recurring: 'Récurrente',
  role: 'Auteur',
  text: 'Texte',
  conversation: 'Conversation',
  uid: 'Identifiant',
  above: 'Au-dessus du seuil',
  categoryName: 'Catégorie',
  key: 'Clé',
};

type Row = Record<string, unknown>;

// Champs techniques de la synchronisation : sans intérêt pour l'utilisateur, ils ne sont pas écrits.
const INTERNAL_FIELDS = ['syncStatus', 'receiptSent', 'receiptJobId', 'receiptStatus', 'receiptSentAt'];

function cellOf(value: unknown): Cell {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  return JSON.stringify(value);
}

/** Feuille d'un tableau : colonnes d'abord celles de `first`, puis les autres par ordre alphabétique. */
export function tableSheet(name: string, rows: Row[], first: string[] = []): SheetData {
  const keys = new Set<string>(first);
  for (const row of rows) for (const key of Object.keys(row)) keys.add(key);
  const columns = [...keys].sort((a, b) => {
    const ia = first.indexOf(a);
    const ib = first.indexOf(b);
    if (ia !== -1 || ib !== -1) return (ia === -1 ? Infinity : ia) - (ib === -1 ? Infinity : ib);
    return a.localeCompare(b);
  });
  if (columns.length === 0) return { name, rows: [['Aucune donnée']] };
  const header: Cell[] = columns.map((column) => LABELS[column] ?? column);
  const body: Cell[][] = rows.map((row) => columns.map((column) => cellOf(row[column])));
  return { name, rows: [header, ...body] };
}

export interface BackupSource {
  profile?: Profile;
  transactions: Row[];
  categories: Row[];
  budgets: Row[];
  budgetAlerts: Row[];
  alertStates: Row[];
  lexicon: Row[];
  assistantMessages: Row[];
  mashiaProducts: Row[];
  mashiaSales: Row[];
  mashiaPurchases: Row[];
  mashiaCharges: Row[];
  mashiaWithdrawals: Row[];
}

/** Toutes les feuilles de la sauvegarde. Fonction pure : testable sans base. */
export function backupSheets(source: BackupSource, now: Date): SheetData[] {
  const categoryNames = new Map(source.categories.map((c) => [String(c.id), String(c.name ?? '')]));
  const transactions = [...source.transactions]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.time).localeCompare(String(a.time)))
    .map((t) => {
      const clean = Object.fromEntries(Object.entries(t).filter(([key]) => !INTERNAL_FIELDS.includes(key)));
      return { ...clean, categorie: categoryNames.get(String(t.categoryId ?? '')) ?? (t.categoryId ? '' : 'Autre') };
    });
  const settings: Row[] = PROFILE_FIELDS.map((field) => ({ champ: field, valeur: source.profile?.[field] }))
    .filter((row) => row.valeur !== undefined);
  const account = source.profile?.accountEmail ?? source.profile?.email ?? 'non renseigné';

  return [
    {
      name: 'Lisez-moi',
      rows: [
        ['Sauvegarde MyLittleWallet'],
        ['Date de sauvegarde', localDate(now) + ' ' + now.toTimeString().slice(0, 5)],
        ['Compte', account],
        ['Montants', 'en GNF, nombres entiers'],
        ['Contenu', 'Une feuille par tableau de cet appareil. Les lignes supprimées restent, marquées « Supprimé le ».'],
        ['Non inclus', 'Le jeton de session et l’état de synchronisation.'],
      ],
    },
    tableSheet('Mouvements', transactions, ['id', 'type', 'amount', 'motif', 'categorie', 'categoryId', 'date', 'time', 'space', 'paymentMode', 'quantity', 'unit', 'note']),
    tableSheet('Catégories', source.categories, ['id', 'name', 'kind', 'space', 'active']),
    tableSheet('Budgets', source.budgets, ['id', 'categoryId', 'amount', 'updatedAt']),
    tableSheet('Alertes budget', source.budgetAlerts),
    tableSheet('États alertes', source.alertStates),
    tableSheet('Mots appris', source.lexicon, ['key', 'categoryId', 'uses', 'corrections', 'updatedAt']),
    tableSheet('Assistant', source.assistantMessages, ['createdAt', 'role', 'text', 'conversation']),
    tableSheet('Mashia produits', source.mashiaProducts),
    tableSheet('Mashia ventes', source.mashiaSales),
    tableSheet('Mashia achats', source.mashiaPurchases),
    tableSheet('Mashia charges', source.mashiaCharges),
    tableSheet('Mashia prélèvements', source.mashiaWithdrawals),
    tableSheet('Réglages', settings, ['champ', 'valeur']),
  ];
}

/** Lit la base et produit le fichier .xlsx. */
export async function buildBackup(now = new Date()): Promise<{ bytes: Uint8Array<ArrayBuffer>; filename: string }> {
  const [profile, transactions, categories, budgets, budgetAlerts, alertStates, lexicon, assistantMessages] = await Promise.all([
    db.profile.get('me'),
    db.transactions.toArray(),
    db.categories.toArray(),
    db.budgets.toArray(),
    db.budgetAlerts.toArray(),
    db.alertStates.toArray(),
    db.lexicon.toArray(),
    db.assistantMessages.toArray(),
  ]);
  const [mashiaProducts, mashiaSales, mashiaPurchases, mashiaCharges, mashiaWithdrawals] = await Promise.all([
    db.mashiaProducts.toArray(),
    db.mashiaSales.toArray(),
    db.mashiaPurchases.toArray(),
    db.mashiaCharges.toArray(),
    db.mashiaWithdrawals.toArray(),
  ]);
  const sheets = backupSheets(
    {
      profile,
      transactions,
      categories,
      budgets,
      budgetAlerts,
      alertStates,
      lexicon,
      assistantMessages,
      mashiaProducts,
      mashiaSales,
      mashiaPurchases,
      mashiaCharges,
      mashiaWithdrawals,
    } as unknown as BackupSource,
    now,
  );
  return { bytes: buildWorkbook(sheets) as Uint8Array<ArrayBuffer>, filename: `MyLittleWallet-sauvegarde-${localDate(now)}.xlsx` };
}

/** Téléchargement sur l'appareil (même principe que les PDF). */
export function downloadBackup(bytes: Uint8Array<ArrayBuffer>, filename: string): void {
  const url = URL.createObjectURL(new Blob([bytes], { type: BACKUP_MIME }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
