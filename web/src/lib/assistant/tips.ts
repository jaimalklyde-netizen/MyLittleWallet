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
