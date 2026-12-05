import type { Category, LearnedSpace, LexiconEntry, OperationSpace, Transaction } from '../../db';
import { formatDayLabel, formatGNF, localDate } from '../../format';
import { motifKey, normalizeMotif } from '../normalize';
import { activeTransactions, inMonth, sumByType } from '../stats';
import { suggestCategories } from '../suggest';
import { categoriesOfSpace, spaceInfo } from '../spaces';
import { findAmount, tokenize } from './numbers';
import { parseUtterance, type Intent, type Period, type Sense } from './parse';
import { conversionNote, convertForeign, isConversionOnly, type Conversion } from './currency';
import { friendlyNote, salaryBadge, tipAfterExpense, tipAfterMonth } from './tips';

// Moteur de dialogue de l'assistant : fonction pure. L'interface exécute les actions renvoyées.
// Règles : rien n'est enregistré sans confirmation explicite (« Confirmer » ou « oui »). Jamais de devinette silencieuse.
// Ton : tutoiement, formule d'adresse tournante (ctx.term), quelques emojis.

export interface Draft {
  type: Sense;
  amount?: number;
  motif: string;
  date: string;
  space: OperationSpace;
  /** Catégorie choisie par l'utilisateur dans la conversation (prime sur la suggestion). */
  categoryId?: string;
}

export type Pending =
  | { kind: 'idle' }
  | { kind: 'amount'; draft: Draft }
  | { kind: 'small'; draft: Draft; small: number; big: number }
  | { kind: 'validate'; draft: Draft }
  | { kind: 'duplicate'; draft: Draft }
  | { kind: 'delete'; transactionId: string }
  | { kind: 'nickname' };

export interface EngineContext {
  /** Aujourd'hui, AAAA-MM-JJ. */
  today: string;
  /** Heure courante, HH:MM (détection de doublon à la minute). */
  time: string;
  categories: Category[];
  transactions: Transaction[];
  lexicon: LexiconEntry[];
  typicalAmounts: Record<string, number>;
  /** Formule d'adresse de cette réponse : « ma chérie », « Titi », « love » ou « mon chaton ». */
  term: string;
  /** Tirage entre 0 et 1 pour le message occasionnel (l'interface passe Math.random ; absent = pas de message). */
  random?: () => number;
  /** Sens appris des corrections, par motif normalisé. */
  learnedSenses?: Record<string, Sense>;
  /** Espace appris des corrections, par motif normalisé. */
  learnedSpaces?: Record<string, LearnedSpace>;
}

export interface Entry {
  type: Sense;
  amount: number;
  /** Motif saisi tel quel (sert à l'apprentissage). */
  motif: string;
  /** Libellé enregistré : motif, ou nom de la catégorie à défaut. */
  label: string;
  date: string;
  categoryId?: string;
  space: OperationSpace;
}

export type Action =
  | { type: 'save'; entry: Entry }
  | { type: 'delete'; transactionId: string }
  | { type: 'navigate'; route: string }
  /** Surnom donné par l'utilisateur, utilisé désormais pour s'adresser à lui. */
  | { type: 'set-nickname'; name: string }
  /** « Arrête » : l'assistant se tait et cesse d'écouter. */
  | { type: 'stop' };

export interface Outcome {
  pending: Pending;
  reply: string;
  options: string[];
  action?: Action;
  /** Corrections à retenir pour ce motif (apprentissage) : sens, espace, catégorie. */
  learn?: Learning;
}

export interface Learning {
  /** Motif normalisé. */
  key: string;
  sense?: Sense;
  space?: LearnedSpace;
  /** Catégorie choisie, et celle que l'assistant avait proposée avant (correction). */
  categoryId?: string;
  suggestedFirst?: string;
}

// Réponse du moteur local quand il ne comprend pas : c'est le signal du repli vers l'assistant en ligne.
export const NOT_UNDERSTOOD = "Je n'ai pas compris 🤔 Essaie par exemple :";

export const EXAMPLES = [
  'ajoute une dépense de 25 000 pour le riz',
  "j'ai reçu 500 000 de salaire",
  'investis 100 000 dans des actions',
  'verse 50 000 à mon épargne',
  'combien ai-je dépensé ce mois-ci ?',
];

const YES = new Set(['oui', 'ok', 'valider', 'enregistrer', 'enregistre', 'confirmer', 'confirme', 'accord', 'yes']);
// « modifie » : on ne valide pas, on ouvre le formulaire pour corriger.
const NO = new Set(['non', 'annuler', 'annule', 'stop', 'arrete', 'modifie', 'modifier', 'corriger', 'change', 'changer']);

const IDLE: Pending = { kind: 'idle' };

function decide(tokens: string[]): 'yes' | 'no' | undefined {
  if (tokens.some((token) => NO.has(token))) return 'no';
  if (tokens.some((token) => YES.has(token))) return 'yes';
  return undefined;
}

function shiftDate(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  return localDate(new Date(year, month - 1, day + days));
}

function chooseCategory(draft: Draft, ctx: EngineContext): { categoryId?: string; categoryName: string } {
  if (draft.categoryId) {
    return { categoryId: draft.categoryId, categoryName: ctx.categories.find((category) => category.id === draft.categoryId)?.name ?? 'Autre' };
  }
  const suggestion = suggestCategories(draft.motif, draft.amount ?? 0, draft.type, {
    categories: categoriesOfSpace(ctx.categories, draft.space),
    transactions: ctx.transactions,
    personalLexicon: draft.space === 'personnel' ? ctx.lexicon : [],
    typicalAmounts: draft.space === 'personnel' ? ctx.typicalAmounts : {},
    today: ctx.today,
  });
  const categoryId = suggestion.preselect ?? suggestion.items[0];
  const categoryName = ctx.categories.find((category) => category.id === categoryId)?.name ?? 'Autre';
  return { categoryId, categoryName };
}

function isDuplicate(draft: Draft, ctx: EngineContext): boolean {
  return ctx.transactions.some(
    (t) =>
      !t.deletedAt &&
      t.space === draft.space &&
      t.type === draft.type &&
      t.amount === draft.amount &&
      t.date === draft.date &&
      t.time === ctx.time &&
      motifKey(t.motif) === motifKey(draft.motif),
  );
}

function summary(draft: Draft, amount: number, categoryName: string, ctx: EngineContext): string {
  const spacePrefix = draft.space === 'personnel' ? '' : `${spaceInfo(draft.space).label} · `;
  const typePrefix = draft.type === 'entree' ? 'Entrée : ' : '';
  // Sans motif, la catégorie n'apparaît qu'une fois : « 10 000 GNF, Nourriture ».
  const middle = draft.motif ? `, ${draft.motif}, ${categoryName}` : `, ${categoryName}`;
  const day = draft.date === ctx.today ? '' : `, le ${formatDayLabel(draft.date)}`;
  return `${spacePrefix}${typePrefix}${formatGNF(amount)}${middle}${day}`;
}

function entryOf(draft: Draft, amount: number, ctx: EngineContext): Entry {
  const { categoryId, categoryName } = chooseCategory(draft, ctx);
  return {
    type: draft.type,
    amount,
    motif: draft.motif,
    label: draft.motif || categoryName,
    date: draft.date,
    categoryId,
    space: draft.space,
  };
}

function saveOutcome(draft: Draft, amount: number, ctx: EngineContext, reply: string): Outcome {
  const entry = entryOf(draft, amount, ctx);
  // Astuce seulement si la dépense sort nettement de l'habitude de sa catégorie.
  const tip = entry.type === 'depense' && entry.space === 'personnel' ? tipAfterExpense(entry.categoryId, entry.amount, ctx.transactions) : undefined;
  // Pastille « salaire » à chaque fois ; message chaleureux seulement de temps en temps (tirage, injectable en test).
  const badge = salaryBadge(entry.motif || entry.label);
  // Sans tirage fourni (tests, moteur pur) : pas de message occasionnel, la réponse reste exacte.
  const note = ctx.random ? friendlyNote(entry, ctx.random()) : undefined;
  const lines = [badge, reply, tip, note].filter((line): line is string => Boolean(line));
  return { pending: IDLE, reply: lines.join('\n'), options: [], action: { type: 'save', entry } };
}

// Montant connu : confirmation si petit, doublon, puis validation (ou enregistrement direct).
function finishDraft(draft: Draft, ctx: EngineContext, skipSmallCheck = false): Outcome {
  if (draft.amount === undefined) {
    return { pending: { kind: 'amount', draft }, reply: `Quel est le montant, ${ctx.term} ? 💰`, options: [] };
  }
  const amount = draft.amount;
  if (amount <= 0) {
    return {
      pending: { kind: 'amount', draft: { ...draft, amount: undefined } },
      reply: `Le montant doit être supérieur à 0, ${ctx.term}. Quel est le montant ? 💰`,
      options: [],
    };
  }
  if (amount < 1000 && !skipSmallCheck) {
    const big = amount * 1000;
    return {
      pending: { kind: 'small', draft, small: amount, big },
      reply: `Tu veux dire ${formatGNF(big)}, ou bien ${formatGNF(amount)} ? 🤔`,
      options: [formatGNF(big), formatGNF(amount), 'Annuler'],
    };
  }
  if (isDuplicate(draft, ctx)) {
    return {
      pending: { kind: 'duplicate', draft },
      reply: "Une opération identique vient d'être enregistrée à cette minute. On l'enregistre quand même ? 🤔",
      options: ['Confirmer', 'Annuler'],
    };
  }
  // Jamais d'enregistrement direct : une confirmation est toujours demandée.
  const { categoryName } = chooseCategory(draft, ctx);
  return {
    pending: { kind: 'validate', draft },
    reply: `C'est bien ça, ${ctx.term} ? 🤔 ${summary(draft, amount, categoryName, ctx)}.`,
    options: ['Confirmer', 'Annuler'],
  };
}

function answer(period: Period, ctx: EngineContext): string {
  const active = activeTransactions(ctx.transactions);
  let items: Transaction[];
  let label: string;
  let withTip = false;
  if (period === 'day') {
    items = active.filter((t) => t.date === ctx.today);
    label = 'Aujourd’hui';
  } else if (period === 'week') {
    const from = shiftDate(ctx.today, -6);
    items = active.filter((t) => t.date >= from && t.date <= ctx.today);
    label = 'Cette semaine (7 derniers jours)';
  } else {
    items = inMonth(active, ctx.today.slice(0, 7));
    label = 'Ce mois';
    withTip = true;
  }
  const spent = sumByType(items, 'depense');
  const received = sumByType(items, 'entree');
  const base = `📊 ${label} : dépenses ${formatGNF(spent)}, entrées ${formatGNF(received)}, solde ${formatGNF(received - spent)}.`;
  const tip = withTip ? tipAfterMonth(spent, received) : undefined;
  return tip ? `${base}
${tip}` : base;
}

// Surnom : une question simple quand il manque, sinon confirmation immédiate.
function cleanNickname(raw: string): string {
  return raw.trim().replace(/[.!?,;:]+$/, '').trim().slice(0, 24);
}

function lastExpense(transactions: Transaction[]): Transaction | undefined {
  return activeTransactions(transactions)
    .filter((t) => t.type === 'depense' && t.space === 'personnel')
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))[0];
}

// Sens d'une correction : « c'est une entrée », « non, c'est une dépense ».
function senseCorrection(tokens: string[]): Sense | undefined {
  if (tokens.some((token) => ['entree', 'recu', 'revenu', 'salaire'].includes(token))) return 'entree';
  if (tokens.some((token) => ['depense', 'paye', 'achete'].includes(token))) return 'depense';
  return undefined;
}

// Espace d'une correction : « non, c'est pour l'épargne ». Les mots sont ceux de l'espace, sans accents.
const SPACE_CORRECTIONS = new Map<string, OperationSpace>([
  ['investissement', 'investissement'], ['investir', 'investissement'], ['placement', 'investissement'],
  ['epargne', 'epargne'], ['epargner', 'epargne'],
  ['dette', 'dette'], ['dettes', 'dette'], ['emprunt', 'dette'],
  ['perso', 'personnel'], ['personnel', 'personnel'], ['personnelle', 'personnel'],
]);

function spaceCorrection(tokens: string[]): OperationSpace | undefined {
  for (const token of tokens) {
    const space = SPACE_CORRECTIONS.get(token);
    if (space) return space;
  }
  return undefined;
}

// Catégorie d'une correction : « non, c'est transport ». La catégorie dont tous les mots figurent dans la phrase l'emporte, la plus précise d'abord.
function categoryCorrection(tokens: string[], categories: Category[]): Category | undefined {
  let best: Category | undefined;
  let bestWords = 0;
  for (const category of categories) {
    const words = normalizeMotif(category.name).split(' ').filter(Boolean);
    if (words.length === 0 || !words.every((word) => tokens.includes(word))) continue;
    if (words.length > bestWords) {
      best = category;
      bestWords = words.length;
    }
  }
  return best;
}

// Sens par défaut d'un espace corrigé : un versement en épargne est une entrée ; un achat, un remboursement ou un retrait sont des sorties.
function defaultSenseOf(space: OperationSpace): Sense {
  return space === 'epargne' ? 'entree' : 'depense';
}

// Espace et sens d'une phrase, après ce que l'utilisateur a appris. Un espace ou un sens dit dans la phrase l'emporte.
function learnedFor(intent: Extract<Intent, { kind: 'add' }>, ctx: EngineContext): { space: OperationSpace; type: Sense } {
  if (intent.space !== 'personnel') return { space: intent.space, type: intent.type };
  const key = motifKey(intent.motif);
  const learnedSpace = key ? ctx.learnedSpaces?.[key] : undefined;
  if (learnedSpace) return { space: learnedSpace.space, type: intent.explicit ? intent.type : learnedSpace.sense };
  const learnedSense = !intent.explicit && key ? ctx.learnedSenses?.[key] : undefined;
  return { space: 'personnel', type: learnedSense ?? intent.type };
}

function fromIntent(intent: Intent, ctx: EngineContext): Outcome {
  switch (intent.kind) {
    case 'add': {
      // Un espace ou un sens déjà corrigés pour ce motif s'appliquent, sauf si la phrase dit elle-même l'espace ou le sens.
      const learned = learnedFor(intent, ctx);
      const draft: Draft = {
        type: learned.type,
        amount: intent.amount,
        motif: intent.motif,
        date: shiftDate(ctx.today, intent.dayOffset),
        space: learned.space,
      };
      return finishDraft(draft, ctx);
    }
    case 'query':
      return { pending: IDLE, reply: answer(intent.period, ctx), options: [] };
    case 'open':
      return {
        pending: IDLE,
        reply: `J'ouvre ${intent.label} 🧭`,
        options: [],
        action: { type: 'navigate', route: intent.route },
      };
    case 'delete-last': {
      const last = lastExpense(ctx.transactions);
      if (!last) return { pending: IDLE, reply: `Il n'y a aucune dépense à supprimer, ${ctx.term}. 🤷`, options: [] };
      const name = last.motif || 'dépense';
      return {
        pending: { kind: 'delete', transactionId: last.id },
        reply: `Je supprime « ${name}, ${formatGNF(last.amount)} » du ${formatDayLabel(last.date)} ? 🗑️`,
        options: ['Confirmer', 'Annuler'],
      };
    }
    case 'stop':
      return { pending: IDLE, reply: `D'accord, ${ctx.term}, je me tais 🤐 Dis-moi quand tu veux reprendre 💛`, options: [], action: { type: 'stop' } };
    case 'nickname':
      if (intent.name) {
        return {
          pending: IDLE,
          reply: `D'accord, désormais je t'appellerai ${intent.name} 💛`,
          options: [],
          action: { type: 'set-nickname', name: intent.name },
        };
      }
      return { pending: { kind: 'nickname' }, reply: `Comment veux-tu que je t'appelle ? 🥰`, options: [] };
    case 'unknown':
      return { pending: IDLE, reply: NOT_UNDERSTOOD, options: EXAMPLES };
  }
}

// Montant en devise étrangère : converti en GNF avant toute réponse. Une simple question de conversion ne
// fait qu'afficher le calcul ; une opération est traitée avec son équivalent, et la conversion est rappelée.
export function respond(text: string, pending: Pending, ctx: EngineContext): Outcome {
  const found = convertForeign(text);
  if (!found) return respondCore(text, pending, ctx);
  const conversion: Conversion = found.conversion;
  if (isConversionOnly(text)) {
    return { pending, reply: conversionNote(conversion), options: [] };
  }
  const outcome = respondCore(found.text, pending, ctx);
  if (outcome.reply === NOT_UNDERSTOOD) return outcome;
  return { ...outcome, reply: `${conversionNote(conversion)}
${outcome.reply}` };
}

function respondCore(text: string, pending: Pending, ctx: EngineContext): Outcome {
  const tokens = tokenize(text);
  const choice = decide(tokens);
  const term = ctx.term;
  // Annulation : rien n'est enregistré, et l'assistant demande ce qu'il doit mieux comprendre.
  const clarify = `D'accord, ${term}, rien n'est enregistré 💛 Qu'est-ce que je dois mieux comprendre ? Précise le montant, le motif ou l'espace (personnel, investissement, épargne ou dette).`;

  switch (pending.kind) {
    case 'idle':
      return fromIntent(parseUtterance(text), ctx);

    case 'amount': {
      if (choice === 'no') return { pending: IDLE, reply: clarify, options: [] };
      const found = findAmount(tokens);
      if (!found) {
        return { pending, reply: `Je n'ai pas trouvé de montant. Quel est le montant, ${term} ? 💰`, options: [] };
      }
      return finishDraft({ ...pending.draft, amount: found.value }, ctx);
    }

    case 'small': {
      if (choice === 'no') return { pending: IDLE, reply: clarify, options: [] };
      const found = findAmount(tokens);
      if (found && (found.value === pending.big || found.value === pending.small)) {
        return finishDraft({ ...pending.draft, amount: found.value }, ctx, true);
      }
      return {
        pending,
        reply: `Choisis ${formatGNF(pending.big)} ou ${formatGNF(pending.small)}, ${term}. 🤔`,
        options: [formatGNF(pending.big), formatGNF(pending.small), 'Annuler'],
      };
    }

    case 'validate': {
      if (choice === 'yes') return saveOutcome(pending.draft, pending.draft.amount ?? 0, ctx, `Enregistré ✅ Merci, ${term} 💛`);
      if (choice === 'no') {
        // Correction : « non, c'est une entrée », « non, 50 000 », « non, c'est pour l'épargne », « non, c'est transport ».
        // La proposition est refaite, et ce qui change est retenu pour ce motif.
        const sense = senseCorrection(tokens);
        const found = findAmount(tokens);
        const space = spaceCorrection(tokens);
        const targetSpace = space ?? pending.draft.space;
        const category = categoryCorrection(tokens, categoriesOfSpace(ctx.categories, targetSpace));
        if (sense === undefined && found === undefined && space === undefined && category === undefined) {
          return { pending: IDLE, reply: clarify, options: [] };
        }
        const previous = chooseCategory(pending.draft, ctx).categoryId;
        const draft: Draft = {
          ...pending.draft,
          type: sense ?? (space !== undefined ? defaultSenseOf(space) : pending.draft.type),
          amount: found?.value ?? pending.draft.amount,
          space: targetSpace,
          // Un changement d'espace retire la catégorie de l'ancien espace.
          categoryId: category?.id ?? (space === undefined ? pending.draft.categoryId : undefined),
        };
        const outcome = finishDraft(draft, ctx);
        const key = motifKey(draft.motif);
        if (!key) return outcome;
        const learn: Learning = { key };
        if (sense !== undefined && targetSpace === 'personnel') learn.sense = sense;
        if (space !== undefined) learn.space = { space, sense: draft.type };
        if (category && targetSpace === 'personnel') {
          learn.categoryId = category.id;
          learn.suggestedFirst = previous;
        }
        return Object.keys(learn).length > 1 ? { ...outcome, learn } : outcome;
      }
      return { pending, reply: `Tu confirmes, ${term} ? 💛`, options: ['Confirmer', 'Annuler'] };
    }

    case 'duplicate': {
      if (choice === 'yes') return saveOutcome(pending.draft, pending.draft.amount ?? 0, ctx, 'Enregistré ✅');
      return { pending: IDLE, reply: clarify, options: [] };
    }

    case 'nickname': {
      if (choice === 'no') return { pending: IDLE, reply: `D'accord, ${term} 💛`, options: [] };
      const name = cleanNickname(text);
      if (!name) return { pending, reply: `Je n'ai pas compris, comment veux-tu que je t'appelle ? 🥰`, options: [] };
      return { pending: IDLE, reply: `D'accord, désormais je t'appellerai ${name} 💛`, options: [], action: { type: 'set-nickname', name } };
    }

    case 'delete': {
      if (choice === 'yes') {
        return {
          pending: IDLE,
          reply: 'Dépense supprimée 🗑️',
          options: [],
          action: { type: 'delete', transactionId: pending.transactionId },
        };
      }
      return { pending: IDLE, reply: `D'accord, ${term}, rien n'est supprimé 💛`, options: [] };
    }
  }
}
