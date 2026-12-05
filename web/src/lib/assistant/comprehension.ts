// Analyse locale des échanges avec l'assistant : pour chaque phrase de l'utilisateur, la réponse dit-elle
// qu'il a compris (une opération proposée, une question répondue) ou non (phrase rejetée, montant absent,
// proposition annulée). Le score en pourcentage vise 100 %. Rien ne quitte l'appareil.

export const TARGET_PERCENT = 100;

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
}

export type MissKind = 'not-understood' | 'no-amount' | 'cancelled' | 'corrected';

export interface ComprehensionReport {
  /** Phrases de l'utilisateur ayant reçu une réponse. */
  turns: number;
  understood: number;
  /** Score en pourcentage ; null tant qu'aucune phrase n'a été analysée. */
  percent: number | null;
  misses: { kind: MissKind; text: string }[];
  /** Conseils concrets, dans l'ordre de l'importance des échecs. */
  advice: string[];
}

const NOT_UNDERSTOOD = /^Je n'ai pas compris/;
// « Quel est le montant ? » est une question normale, pas un échec : seul « pas trouvé » en est un.
const NO_AMOUNT = /^Je n'ai pas trouvé de montant/;
const CANCELLED = /rien n'est enregistré/;
// Proposition de l'assistant : une correction de l'utilisateur vient juste après.
const PROPOSAL = /^C'est bien ça/;
const CORRECTION = /\b(non|plutôt|corrige|corriger|modifie|modifier|c'est une|c'est un|c’est une|c’est un|c'est pour|c’est pour|c'est dans|c’est dans|catégorie|categorie)\b/i;

function classify(reply: string): MissKind | undefined {
  if (NOT_UNDERSTOOD.test(reply)) return 'not-understood';
  if (NO_AMOUNT.test(reply)) return 'no-amount';
  if (CANCELLED.test(reply)) return 'cancelled';
  return undefined;
}

const ADVICE: Record<MissKind, string> = {
  'not-understood': 'Commence par un verbe simple : « ajoute », « investis », « verse », « rembourse » ou « combien ».',
  'no-amount': 'Écris le montant en chiffres : 25000, 25 000 ou 25k.',
  cancelled: 'Précise le motif et l’espace avant de valider, par exemple « 25 000 riz » ou « verse 50 000 à mon épargne ».',
  corrected: 'Quand l’assistant se trompe, dis seulement la correction : « non, c’est une entrée » ou « non, 50 000 ». Il retient le sens du motif.',
};

export function comprehensionReport(messages: ChatTurn[]): ComprehensionReport {
  const ordered = [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  let turns = 0;
  let understood = 0;
  const misses: ComprehensionReport['misses'] = [];

  for (let i = 0; i < ordered.length; i++) {
    const message = ordered[i];
    const next = ordered[i + 1];
    // Une phrase compte seulement si la réponse suit immédiatement (sans autre phrase entre les deux).
    if (message.role !== 'user' || next?.role !== 'assistant') continue;
    turns += 1;
    const before = ordered[i - 1];
    const correcting = before?.role === 'assistant' && PROPOSAL.test(before.text) && CORRECTION.test(message.text);
    const kind = correcting ? 'corrected' : classify(next.text);
    if (kind) misses.push({ kind, text: message.text.length > 60 ? `${message.text.slice(0, 59)}…` : message.text });
    else understood += 1;
  }

  const percent = turns === 0 ? null : Math.round((understood / turns) * 100);
  const kinds = new Set(misses.map((miss) => miss.kind));
  const advice = (['not-understood', 'no-amount', 'cancelled', 'corrected'] as MissKind[]).filter((kind) => kinds.has(kind)).map((kind) => ADVICE[kind]);
  if (percent !== null && percent < TARGET_PERCENT && advice.length === 0) {
    advice.push('Continue comme ça : chaque phrase bien comprise rapproche de 100 %.');
  }
  return { turns, understood, percent, misses: misses.slice(-5), advice };
}
