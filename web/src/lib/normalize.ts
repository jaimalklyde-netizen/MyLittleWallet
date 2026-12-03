// Normalisation des motifs : minuscules, sans accents, sans ponctuation, espaces réduits.

export function normalizeMotif(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Distance d'édition (Levenshtein), utilisée pour tolérer une faute sur les mots de plus de 4 lettres.
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const saved = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = saved;
    }
  }
  return prev[b.length];
}

// Clé de regroupement d'un motif : sa forme normalisée (sert au lexique personnel et aux statistiques).
export function motifKey(motif: string): string {
  return normalizeMotif(motif);
}
