import type { Category, LexiconEntry, Transaction } from '../../db';
import { formatDayLabel, formatGNF, localDate } from '../../format';
import { motifKey } from '../normalize';
import { activeTransactions, inMonth, sumByType } from '../stats';
import { suggestCategories } from '../suggest';
import { findAmount, tokenize } from './numbers';
import { parseUtterance, type Intent, type Period, type Sense } from './parse';

// Moteur de dialogue de l'assistant : fonction pure. L'interface exécute les actions renvoyées.
// Règle : rien n'est enregistré sans « oui » (sauf réglage « enregistrer directement »). Jamais de devinette silencieuse.

export interface Draft {
  type: Sense;
  amount?: number;
  motif: string;
  date: string;
}

export type Pending =
  | { kind: 'idle' }
  | { kind: 'amount'; draft: Draft }
  | { kind: 'small'; draft: Draft; small: number; big: number }
  | { kind: 'validate'; draft: Draft }
  | { kind: 'duplicate'; draft: Draft }
  | { kind: 'delete'; transactionId: string };

export interface EngineContext {
  /** Aujourd'hui, AAAA-MM-JJ. */
  today: string;
  /** Heure courante, HH:MM (détection de doublon à la minute). */
  time: string;
  categories: Category[];
  transactions: Transaction[];
  lexicon: LexiconEntry[];
  typicalAmounts: Record<string, number>;
  autoSave: boolean;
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
}

export type Action =
  | { type: 'save'; entry: Entry }
  | { type: 'delete'; transactionId: string }
  | { type: 'navigate'; route: string };

export interface Outcome {
  pending: Pending;
  reply: string;
  options: string[];
  action?: Action;
}

// Réponse du moteur local quand il ne comprend pas : c'est le signal du repli vers l'assistant en ligne.
export const NOT_UNDERSTOOD = "Je n'ai pas compris. Essayez :";

export const EXAMPLES = [
  'ajoute une dépense de 25 000 pour le riz',
  "j'ai reçu 500 000 de salaire",
  'combien ai-je dépensé ce mois-ci ?',
];

const YES = new Set(['oui', 'ok', 'valider', 'enregistrer', 'enregistre', 'confirmer', 'confirme', 'accord', 'yes']);
const NO = new Set(['non', 'annuler', 'annule', 'stop', 'arrete']);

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
  const suggestion = suggestCategories(draft.motif, draft.amount ?? 0, draft.type, {
    categories: ctx.categories,
    transactions: ctx.transactions,
    personalLexicon: ctx.lexicon,
    typicalAmounts: ctx.typicalAmounts,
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
      t.space === 'personnel' &&
      t.type === draft.type &&
      t.amount === draft.amount &&
      t.date === draft.date &&
      t.time === ctx.time &&
      motifKey(t.motif) === motifKey(draft.motif),
  );
}

function summary(draft: Draft, amount: number, categoryName: string, ctx: EngineContext): string {
  const prefix = draft.type === 'entree' ? 'Entrée : ' : '';
  // Sans motif, la catégorie n'apparaît qu'une fois : « 10 000 GNF, Nourriture ».
  const middle = draft.motif ? `, ${draft.motif}, ${categoryName}` : `, ${categoryName}`;
  const day = draft.date === ctx.today ? '' : `, le ${formatDayLabel(draft.date)}`;
  return `${prefix}${formatGNF(amount)}${middle}${day}`;
}

function saveOutcome(draft: Draft, amount: number, ctx: EngineContext, reply: string): Outcome {
  const { categoryId, categoryName } = chooseCategory(draft, ctx);
  const entry: Entry = {
    type: draft.type,
    amount,
    motif: draft.motif,
    label: draft.motif || categoryName,
    date: draft.date,
    categoryId,
  };
  return { pending: IDLE, reply, options: [], action: { type: 'save', entry } };
}

// Montant connu : confirmation si petit, doublon, puis validation (ou enregistrement direct).
function finishDraft(draft: Draft, ctx: EngineContext, skipSmallCheck = false): Outcome {
  if (draft.amount === undefined) {
    return { pending: { kind: 'amount', draft }, reply: 'Quel est le montant ?', options: [] };
  }
  const amount = draft.amount;
  if (amount <= 0) {
    return {
      pending: { kind: 'amount', draft: { ...draft, amount: undefined } },
      reply: 'Le montant doit être supérieur à 0. Quel est le montant ?',
      options: [],
    };
  }
  if (amount < 1000 && !skipSmallCheck) {
    const big = amount * 1000;
    return {
      pending: { kind: 'small', draft, small: amount, big },
      reply: `Vous voulez dire ${formatGNF(big)}, ou bien ${formatGNF(amount)} ?`,
      options: [formatGNF(big), formatGNF(amount), 'Annuler'],
    };
  }
  if (isDuplicate(draft, ctx)) {
    return {
      pending: { kind: 'duplicate', draft },
      reply: "Une dépense identique vient d'être enregistrée à cette minute. Enregistrer quand même ?",
      options: ['Oui', 'Non'],
    };
  }
  const { categoryName } = chooseCategory(draft, ctx);
  if (ctx.autoSave) {
    return saveOutcome(draft, amount, ctx, `Enregistré : ${summary(draft, amount, categoryName, ctx)}.`);
  }
  return {
    pending: { kind: 'validate', draft },
    reply: `${summary(draft, amount, categoryName, ctx)}. Valider ?`,
    options: ['Valider', 'Annuler'],
  };
}

function answer(period: Period, ctx: EngineContext): string {
  const active = activeTransactions(ctx.transactions);
  let items: Transaction[];
  let label: string;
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
  }
  const spent = sumByType(items, 'depense');
  const received = sumByType(items, 'entree');
  return `${label} : dépenses ${formatGNF(spent)}, entrées ${formatGNF(received)}, solde ${formatGNF(received - spent)}.`;
}

function lastExpense(transactions: Transaction[]): Transaction | undefined {
  return activeTransactions(transactions)
    .filter((t) => t.type === 'depense')
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))[0];
}

function fromIntent(intent: Intent, ctx: EngineContext): Outcome {
  switch (intent.kind) {
    case 'add': {
      const draft: Draft = {
        type: intent.type,
        amount: intent.amount,
        motif: intent.motif,
        date: shiftDate(ctx.today, intent.dayOffset),
      };
      return finishDraft(draft, ctx);
    }
    case 'query':
      return { pending: IDLE, reply: answer(intent.period, ctx), options: [] };
    case 'open':
      return {
        pending: IDLE,
        reply: `Ouverture : ${intent.label}.`,
        options: [],
        action: { type: 'navigate', route: intent.route },
      };
    case 'delete-last': {
      const last = lastExpense(ctx.transactions);
      if (!last) return { pending: IDLE, reply: 'Aucune dépense à supprimer.', options: [] };
      const name = last.motif || 'dépense';
      return {
        pending: { kind: 'delete', transactionId: last.id },
        reply: `Supprimer « ${name}, ${formatGNF(last.amount)} » du ${formatDayLabel(last.date)} ?`,
        options: ['Oui', 'Non'],
      };
    }
    case 'unknown':
      return { pending: IDLE, reply: NOT_UNDERSTOOD, options: EXAMPLES };
  }
}

export function respond(text: string, pending: Pending, ctx: EngineContext): Outcome {
  const tokens = tokenize(text);
  const choice = decide(tokens);

  switch (pending.kind) {
    case 'idle':
      return fromIntent(parseUtterance(text), ctx);

    case 'amount': {
      if (choice === 'no') return { pending: IDLE, reply: "D'accord, rien n'est enregistré.", options: [] };
      const found = findAmount(tokens);
      if (!found) {
        return { pending, reply: "Je n'ai pas trouvé de montant. Quel est le montant ?", options: [] };
      }
      return finishDraft({ ...pending.draft, amount: found.value }, ctx);
    }

    case 'small': {
      if (choice === 'no') return { pending: IDLE, reply: "D'accord, rien n'est enregistré.", options: [] };
      const found = findAmount(tokens);
      if (found && (found.value === pending.big || found.value === pending.small)) {
        return finishDraft({ ...pending.draft, amount: found.value }, ctx, true);
      }
      return {
        pending,
        reply: `Choisissez ${formatGNF(pending.big)} ou ${formatGNF(pending.small)}.`,
        options: [formatGNF(pending.big), formatGNF(pending.small), 'Annuler'],
      };
    }

    case 'validate': {
      if (choice === 'no') return { pending: IDLE, reply: "D'accord, rien n'est enregistré.", options: [] };
      if (choice === 'yes') return saveOutcome(pending.draft, pending.draft.amount ?? 0, ctx, 'Enregistré.');
      return { pending, reply: 'Dites « oui » pour enregistrer ou « non » pour annuler.', options: ['Valider', 'Annuler'] };
    }

    case 'duplicate': {
      if (choice === 'yes') return saveOutcome(pending.draft, pending.draft.amount ?? 0, ctx, 'Enregistré.');
      return { pending: IDLE, reply: "D'accord, rien n'est enregistré.", options: [] };
    }

    case 'delete': {
      if (choice === 'yes') {
        return {
          pending: IDLE,
          reply: 'Dépense supprimée.',
          options: [],
          action: { type: 'delete', transactionId: pending.transactionId },
        };
      }
      return { pending: IDLE, reply: "D'accord, rien n'est supprimé.", options: [] };
    }
  }
}
