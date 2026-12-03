import { editDistance, normalizeMotif } from './normalize';

// Lexique de départ (cahier, section 6). Associe des mots courants en Guinée à une catégorie.
// Les identifiants correspondent à ceux de seed.ts.
export const DEFAULT_LEXICON: Record<string, string[]> = {
  'cat-essence': ['essence', 'carburant', 'gasoil', 'gazoil', 'plein', 'super'],
  'cat-loyer': ['loyer', 'maison', 'appartement', 'bailleur'],
  'cat-nourriture': ['repas', 'riz', 'pain', 'poisson', 'legumes', 'marche', 'courses', 'dejeuner', 'diner', 'petit-dejeuner', 'restaurant'],
  'cat-plaisir': ['sortie', 'cinema', 'jeux', 'boisson', 'soiree', 'fete', 'restaurant'],
  'cat-transport': ['taxi', 'taxi-moto', 'moto', 'bus', 'transport', 'course'],
  'cat-communication': ['credit', 'recharge', 'forfait', 'internet', 'data'],
  'cat-factures': ['electricite', 'courant', 'eau', 'facture', 'abonnement'],
  'cat-sante': ['pharmacie', 'medicament', 'docteur', 'hopital', 'consultation'],
  'cat-famille': ['famille', 'enfants', 'cadeau', 'mariage', 'bapteme'],
  'cat-education': ['ecole', 'cours', 'scolarite', 'livres', 'frais'],
  'cat-epargne': ['epargne', 'tontine', 'economie'],
  'cat-salaire': ['salaire', 'paie'],
  'cat-vente': ['vente', 'vendu'],
};

// Mots du lexique, normalisés, avec la catégorie associée.
const WORD_INDEX: { word: string; categoryId: string }[] = Object.entries(DEFAULT_LEXICON).flatMap(([categoryId, words]) =>
  words.map((word) => ({ word: normalizeMotif(word), categoryId })),
);

// Renvoie, pour chaque catégorie, le score lexical a ∈ [0, 1] (1 = mot exact, 0.8 = faute tolérée).
export function lexiconScores(motif: string): Map<string, number> {
  const scores = new Map<string, number>();
  const tokens = normalizeMotif(motif).split(' ').filter(Boolean);
  for (const token of tokens) {
    for (const entry of WORD_INDEX) {
      let score = 0;
      if (token === entry.word) score = 1;
      else if (token.length > 4 && entry.word.length > 4 && editDistance(token, entry.word) <= 1) score = 0.8;
      if (score > (scores.get(entry.categoryId) ?? 0)) scores.set(entry.categoryId, score);
    }
  }
  return scores;
}
