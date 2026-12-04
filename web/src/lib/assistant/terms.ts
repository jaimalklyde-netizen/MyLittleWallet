// Formules d'adresse de l'assistant : une par réponse, tournante, tutoiement toujours.

export const TERMS = ['ma chérie', 'Titi', 'love', 'mon chaton'] as const;

/** Formule pour la n-ième réponse de l'assistant (tourne d'une réponse à l'autre). */
export function termAt(index: number): string {
  return TERMS[((index % TERMS.length) + TERMS.length) % TERMS.length];
}
