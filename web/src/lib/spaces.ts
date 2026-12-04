// Espaces de saisie du compte personnel et leurs catégories de départ, avec des motifs prédéfinis.
// Dans un espace : « entrée » augmente le solde de l'espace, « dépense » le diminue (sortie).
import type { Category, OperationSpace, Space, Transaction } from '../db';

export interface SpaceInfo {
  id: OperationSpace;
  label: string;
  description: string;
  /** Libellés des deux sens d'une opération dans cet espace. */
  inLabel: string;
  outLabel: string;
}

export const SPACES: readonly SpaceInfo[] = [
  { id: 'personnel', label: 'Personnel', description: 'Dépenses et entrées du quotidien', inLabel: 'Entrée', outLabel: 'Dépense' },
  { id: 'investissement', label: 'Investissement', description: 'Achats, revenus et valeurs', inLabel: 'Revenu', outLabel: 'Investissement' },
  { id: 'epargne', label: 'Épargne', description: 'Versements et retraits', inLabel: 'Versement', outLabel: 'Retrait' },
  { id: 'dette', label: 'Dette', description: 'Emprunts et remboursements', inLabel: 'Emprunt reçu', outLabel: 'Remboursement' },
];

export type SpaceCategory = Omit<Category, 'active'> & { space: OperationSpace; motifs: string[] };

// Catégories de départ des espaces hors personnel. Ajoutées une seule fois si absentes (voir seed.ts).
export const SPACE_CATEGORIES: readonly SpaceCategory[] = [
  { id: 'cat-inv-actions', name: 'Actions et bourse', kind: 'depense', space: 'investissement', motifs: ["Achat d'actions", 'Frais de courtage', 'Investissement en cours'] },
  { id: 'cat-inv-immobilier', name: 'Immobilier', kind: 'depense', space: 'investissement', motifs: ['Achat de terrain', 'Travaux', 'Acompte'] },
  { id: 'cat-inv-commerce', name: 'Commerce et stock', kind: 'depense', space: 'investissement', motifs: ['Achat de stock', 'Matériel', 'Fonds de commerce'] },
  { id: 'cat-inv-revenu', name: 'Revenus d’investissement', kind: 'entree', space: 'investissement', motifs: ['Dividendes', 'Loyer perçu', 'Revente'] },
  { id: 'cat-ep-precaution', name: 'Épargne de précaution', kind: 'entree', space: 'epargne', motifs: ['Versement', "Retrait d'urgence"] },
  { id: 'cat-ep-projet', name: 'Projet', kind: 'entree', space: 'epargne', motifs: ['Versement projet', 'Retrait projet'] },
  { id: 'cat-ep-tontine', name: 'Tontine', kind: 'entree', space: 'epargne', motifs: ['Cotisation', 'Réception de la tontine'] },
  { id: 'cat-ep-retrait', name: 'Retraits', kind: 'depense', space: 'epargne', motifs: ['Retrait d’urgence', 'Retrait projet'] },
  { id: 'cat-dt-emprunt', name: 'Emprunt reçu', kind: 'entree', space: 'dette', motifs: ['Prêt reçu', 'Crédit fournisseur'] },
  { id: 'cat-dt-remboursement', name: 'Remboursement', kind: 'depense', space: 'dette', motifs: ['Mensualité', 'Remboursement partiel', 'Solde du prêt'] },
  { id: 'cat-dt-pret', name: 'Prêt accordé', kind: 'depense', space: 'dette', motifs: ['Prêt à un proche'] },
  { id: 'cat-dt-interets', name: 'Intérêts', kind: 'depense', space: 'dette', motifs: ['Intérêts payés'] },
];

// Type proposé à l'ouverture d'une saisie : celui de la première catégorie de l'espace (épargne : entrée, sinon dépense).
export function defaultKindOf(space: OperationSpace): 'depense' | 'entree' {
  return SPACE_CATEGORIES.find((category) => category.space === space)?.kind ?? 'depense';
}

export function spaceInfo(id: string): SpaceInfo {
  return SPACES.find((space) => space.id === id) ?? SPACES[0];
}

// Catégorie d'un espace : les catégories sans espace appartiennent au personnel.
export function spaceOfCategory(category: Pick<Category, 'space'>): OperationSpace {
  return category.space ?? 'personnel';
}

// Solde d'un espace : entrées moins dépenses, sur les opérations non supprimées.
export function spaceBalance(transactions: Transaction[], space: OperationSpace): { incomes: number; outflows: number; balance: number } {
  let incomes = 0;
  let outflows = 0;
  for (const tx of transactions) {
    if (tx.deletedAt || tx.space !== space) continue;
    if (tx.type === 'entree') incomes += tx.amount;
    if (tx.type === 'depense') outflows += tx.amount;
  }
  return { incomes, outflows, balance: incomes - outflows };
}

export function motifsFor(categoryId: string | undefined, categories: Category[]): string[] {
  if (!categoryId) return [];
  const found = categories.find((category) => category.id === categoryId);
  return found?.motifs ?? SPACE_CATEGORIES.find((category) => category.id === categoryId)?.motifs ?? [];
}

// Espace d'une opération enregistrée. Mashia a ses propres tables : il n'entre pas dans la saisie des espaces.
export function operationSpaceOf(space: Space | undefined): OperationSpace {
  return space === 'investissement' || space === 'epargne' || space === 'dette' ? space : 'personnel';
}

// Espace demandé dans l'adresse (?espace=…). Valeur inconnue ou absente : personnel.
export function spaceParam(raw: string | null | undefined): OperationSpace {
  return SPACES.find((space) => space.id === raw)?.id ?? 'personnel';
}

// Catégories d'un espace (une catégorie sans espace appartient au personnel).
export function categoriesOfSpace(categories: Category[], space: OperationSpace): Category[] {
  return categories.filter((category) => spaceOfCategory(category) === space);
}

// Opérations de tous les espaces de saisie, non supprimées (Mashia exclu).
export function allOperations(transactions: Transaction[]): Transaction[] {
  return transactions.filter((tx) => !tx.deletedAt && tx.space !== 'mashia');
}

// Opérations d'un espace, non supprimées, de la plus récente à la plus ancienne.
export function operationsOfSpace(transactions: Transaction[], space: OperationSpace): Transaction[] {
  return transactions
    .filter((tx) => !tx.deletedAt && tx.space === space)
    .sort((a, b) => (a.date === b.date ? b.time.localeCompare(a.time) : b.date.localeCompare(a.date)));
}
