// Petites astuces financières : données seulement quand la situation le justifie (une dépense nettement
// au-dessus de l'habitude, un mois où l'on dépense presque tout ce qui entre). Sinon, rien n'est ajouté.
import type { Transaction } from '../../db';
import { formatGNF } from '../../format';
import { activeTransactions } from '../stats';

const MIN_PEERS = 3;
const UNUSUAL_RATIO = 3;
const SPENT_SHARE = 0.8;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Astuce après une dépense personnelle nettement plus élevée que d'habitude dans sa catégorie. */
export function tipAfterExpense(categoryId: string | undefined, amount: number, transactions: Transaction[]): string | undefined {
  if (!categoryId || amount <= 0) return undefined;
  const peers = activeTransactions(transactions)
    .filter((t) => t.type === 'depense' && t.space === 'personnel' && t.categoryId === categoryId)
    .map((t) => t.amount);
  if (peers.length < MIN_PEERS) return undefined;
  const usual = median(peers);
  if (usual <= 0 || amount <= usual * UNUSUAL_RATIO) return undefined;
  return `💡 Astuce : c’est environ ${Math.round(amount / usual)} fois ta dépense habituelle dans cette catégorie. Compare deux prix avant le prochain achat : l’écart peut atteindre ${formatGNF(amount - usual)}.`;
}

/** Astuce quand le mois a presque tout absorbé les entrées. */
export function tipAfterMonth(spent: number, received: number): string | undefined {
  if (received <= 0 || spent < received * SPENT_SHARE) return undefined;
  const share = Math.round((spent / received) * 100);
  return `💡 Astuce : tu as dépensé ${share} % de tes entrées ce mois-ci. Mets de côté au moins 10 % dès la prochaine entrée ; les conseils chiffrés sont dans Analyse.`;
}

// Message chaleureux après une saisie : seulement une fois sur trois environ, jamais à chaque phrase.
const FRIENDLY_CHANCE = 1 / 3;
const COMFORT_LINES = [
  '🫶 Ça arrive de dépenser pour soi ou pour les siens. Respire, le budget se reprend dès demain.',
  '🫶 Pas de culpabilité : une dépense se note, et c’est déjà bien de la suivre.',
  '🫶 Fais attention à toi, ma chérie : on regarde le mois ensemble quand tu veux.',
];
const ENCOURAGEMENT_LINES = ['👏 Chaque entrée compte, continue comme ça !', '👏 Bien joué, tu tiens ton suivi, bravo 💪'];
const SALARY_LINES = ['🎉 Un salaire qui rentre : bravo, love 💛', '🎉 Ton salaire est noté, c’est une belle étape 💛'];

/** Vrai pour un motif « salaire » (sans tenir compte de la casse ni des accents). */
export function isSalary(motif: string): boolean {
  return motif.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes('salaire');
}

/** Pastille affichée pour un salaire ; rien pour les autres motifs. */
export function salaryBadge(motif: string): string | undefined {
  return isSalary(motif) ? '💰 Salaire' : undefined;
}

/**
 * Message occasionnel après une saisie. `roll` est un tirage entre 0 (inclus) et 1 (exclu) : le message n'apparaît
 * que si le tirage tombe dans la part FRIENDLY_CHANCE. Le choix du texte reprend le même tirage (pas d'aléa caché).
 */
export function friendlyNote(entry: { type: 'depense' | 'entree'; motif: string; space: string }, roll: number): string | undefined {
  if (roll >= FRIENDLY_CHANCE) return undefined;
  const slot = roll / FRIENDLY_CHANCE; // entre 0 et 1, pour choisir la phrase
  const pick = (lines: string[]) => lines[Math.min(lines.length - 1, Math.floor(slot * lines.length))];
  if (entry.type === 'entree') return isSalary(entry.motif) ? pick(SALARY_LINES) : pick(ENCOURAGEMENT_LINES);
  if (entry.type === 'depense' && entry.space === 'personnel') return pick(COMFORT_LINES);
  return undefined;
}
