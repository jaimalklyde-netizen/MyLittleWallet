import type { Category, LexiconEntry, Transaction } from '../db';
import { lexiconScores } from './lexicon';
import { motifKey } from './normalize';
import { daysBetween, median } from './stats';

// Suggestion de catégorie (cahier, section 6) : score = 0,6 × lexique + 0,3 × médiane + 0,1 × fréquence.
// Entièrement local : aucune IA, aucun réseau.

export interface SuggestContext {
  categories: Category[];
  transactions: Transaction[];
  personalLexicon: LexiconEntry[];
  typicalAmounts: Record<string, number>;
  today: string;
}

export interface Suggestion {
  items: string[];
  preselect?: string;
  scores: Map<string, number>;
}

const MIN_HISTORY = 3;

export function suggestCategories(
  motif: string,
  amount: number,
  kind: 'depense' | 'entree',
  ctx: SuggestContext,
): Suggestion {
  const candidates = ctx.categories.filter((c) => c.active && c.kind === kind);
  const key = motifKey(motif);
  const history = ctx.transactions.filter(
    (t) => !t.deletedAt && t.space === 'personnel' && t.type === kind && t.date <= ctx.today,
  );
  const last90 = history.filter((t) => daysBetween(t.date, ctx.today) <= 90);
  const last30 = history.filter((t) => daysBetween(t.date, ctx.today) <= 30);

  // Médiane par catégorie : historique de 90 jours (3 transactions minimum), sinon médiane de l'onboarding.
  const medians = new Map<string, number>();
  for (const c of candidates) {
    const values = last90.filter((t) => t.categoryId === c.id).map((t) => t.amount);
    if (values.length >= MIN_HISTORY) medians.set(c.id, median(values));
    else if (ctx.typicalAmounts[c.id] > 0) medians.set(c.id, ctx.typicalAmounts[c.id]);
  }

  // Lexique : le choix appris de l'utilisateur remplace le lexique de départ pour ce motif.
  const lexical = lexiconScores(motif);
  const learned = key ? ctx.personalLexicon.find((e) => e.key === key) : undefined;

  // Fréquence récente : catégories utilisées pour ce même motif sur 30 jours.
  const sameMotif = key ? last30.filter((t) => motifKey(t.motif) === key) : [];
  const motifUses = new Map<string, number>();
  for (const t of sameMotif) if (t.categoryId) motifUses.set(t.categoryId, (motifUses.get(t.categoryId) ?? 0) + 1);

  // Usage général sur 90 jours : sert à départager les scores nuls.
  const generalUses = new Map<string, number>();
  for (const t of last90) if (t.categoryId) generalUses.set(t.categoryId, (generalUses.get(t.categoryId) ?? 0) + 1);

  const ranked = candidates
    .map((c, index) => {
      const a = learned ? (learned.categoryId === c.id ? 1 : 0) : (lexical.get(c.id) ?? 0);
      const med = medians.get(c.id);
      const proximity = med && amount > 0 ? Math.exp(-Math.abs(Math.log(amount) - Math.log(med))) : 0;
      // Au-delà d'un facteur 2 de la médiane, le montant ne dit rien : on ne présélectionne pas sur un écart infime.
      const b = proximity >= 0.5 ? proximity : 0;
      const f = sameMotif.length ? (motifUses.get(c.id) ?? 0) / sameMotif.length : 0;
      return { categoryId: c.id, score: 0.6 * a + 0.3 * b + 0.1 * f, index };
    })
    .sort(
      (x, y) =>
        y.score - x.score ||
        (generalUses.get(y.categoryId) ?? 0) - (generalUses.get(x.categoryId) ?? 0) ||
        x.index - y.index,
    );

  const best = ranked[0];
  const second = ranked[1];
  const preselect =
    best && best.score >= 0.7 && best.score - (second?.score ?? 0) >= 0.15 ? best.categoryId : undefined;

  return {
    items: ranked.slice(0, 3).map((r) => r.categoryId),
    preselect,
    scores: new Map(ranked.map((r) => [r.categoryId, r.score])),
  };
}
