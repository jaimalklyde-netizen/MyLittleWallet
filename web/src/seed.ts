import { db, type Category } from './db';
import { SPACE_CATEGORIES } from './lib/spaces';

// Catégories de départ, modifiables plus tard (phase 1). Noms en français.
const DEFAULT_CATEGORIES: Omit<Category, 'active'>[] = [
  { id: 'cat-essence', name: 'Essence', kind: 'depense' },
  { id: 'cat-loyer', name: 'Loyer', kind: 'depense' },
  { id: 'cat-nourriture', name: 'Nourriture', kind: 'depense' },
  { id: 'cat-plaisir', name: 'Plaisir', kind: 'depense' },
  { id: 'cat-transport', name: 'Transport', kind: 'depense' },
  { id: 'cat-communication', name: 'Communication', kind: 'depense' },
  { id: 'cat-factures', name: 'Factures', kind: 'depense' },
  { id: 'cat-sante', name: 'Santé', kind: 'depense' },
  { id: 'cat-famille', name: 'Famille', kind: 'depense' },
  { id: 'cat-education', name: 'Éducation', kind: 'depense' },
  { id: 'cat-epargne', name: 'Épargne', kind: 'depense' },
  { id: 'cat-autre', name: 'Autre', kind: 'depense' },
  { id: 'cat-salaire', name: 'Salaire', kind: 'entree' },
  { id: 'cat-vente', name: 'Vente', kind: 'entree' },
  { id: 'cat-autre-entree', name: 'Autre entrée', kind: 'entree' },
];

/** Catégorie de départ d'origine, ou undefined : sert à savoir si l'utilisateur l'a modifiée. */
export function defaultCategory(id: string): Category | undefined {
  const own = DEFAULT_CATEGORIES.find((c) => c.id === id);
  if (own) return { ...own, space: 'personnel', active: true };
  const shared = SPACE_CATEGORIES.find((c) => c.id === id);
  return shared && { ...shared, active: true };
}

// Catégories manquantes des espaces (ajout seulement : rien n'est modifié ni supprimé).
async function addMissingSpaceCategories(): Promise<void> {
  for (const category of SPACE_CATEGORIES) {
    if (!(await db.categories.get(category.id))) {
      await db.categories.add({ ...category, active: true });
    }
  }
}

// Crée le profil et les catégories au premier lancement. Sans compte, sans réseau.
export async function seedIfEmpty(): Promise<void> {
  await db.transaction('rw', db.profile, db.categories, async () => {
    if ((await db.categories.count()) === 0) {
      await db.categories.bulkAdd(DEFAULT_CATEGORIES.map((c) => ({ ...c, space: 'personnel' as const, active: true })));
    }
    await addMissingSpaceCategories();
    if (!(await db.profile.get('me'))) {
      await db.profile.put({
        id: 'me',
        paymentModes: ['Espèces', 'Orange Money', 'MTN MoMo', 'Autre'],
        onboardingDone: false,
        typicalAmounts: {},
        createdAt: new Date().toISOString(),
      });
    }
  });
}

// Remet les catégories de départ (après une déconnexion vers un autre compte).
export async function seedDefaults(): Promise<void> {
  await db.transaction('rw', db.categories, async () => {
    await db.categories.bulkAdd(DEFAULT_CATEGORIES.map((c) => ({ ...c, space: 'personnel' as const, active: true })));
    await addMissingSpaceCategories();
  });
}
