import type { OperationSpace } from '../../db';
import { findAmount, tokenize } from './numbers';

// Compréhension locale d'une phrase : intention, montant, sens, motif, date (cahier, section 10).

export type Sense = 'depense' | 'entree';
export type Period = 'day' | 'week' | 'month';

export type Intent =
  /** explicit : le sens vient des mots de la phrase (sinon, un sens appris peut le remplacer). */
  | { kind: 'add'; type: Sense; amount?: number; motif: string; dayOffset: number; space: OperationSpace; explicit: boolean }
  | { kind: 'query'; period: Period }
  | { kind: 'open'; route: string; label: string }
  | { kind: 'delete-last' }
  | { kind: 'stop' }
  | { kind: 'nickname'; name?: string }
  | { kind: 'unknown' };

const OPEN_VERBS = new Set(['ouvre', 'ouvrir', 'va', 'aller', 'affiche', 'afficher']);
const SCREENS = new Map<string, { route: string; label: string }>([
  ['accueil', { route: '/', label: 'Accueil' }],
  ['historique', { route: '/historique', label: 'Historique' }],
  ['analyse', { route: '/analyse', label: 'Analyse' }],
  ['mashia', { route: '/mashia', label: 'Mashia' }],
  ['reglages', { route: '/reglages', label: 'Réglages' }],
  ['categories', { route: '/categories', label: 'Catégories' }],
]);
const DELETE_VERBS = new Set(['supprime', 'supprimer', 'efface', 'effacer']);
// « arrête » : l'assistant se tait (lecture à voix haute) et cesse d'écouter.
const HALT_WORDS = new Set(['arrete', 'arrete-toi', 'stop', 'tais', 'tais-toi', 'silence', 'chut']);
// « appelle-moi Bébé », « appelle moi comme mon chaton », « tu peux m'appeler Titi » : le surnom demandé.
const NICKNAME = /\b(?:appelle[- ]moi|appelez[- ]moi|m['’ ]appelles?|m['’]appeler)\b\s*(?:comme\s+|en\s+|:\s*)?(.*)$/i;
const NICKNAME_MAX = 24;
const LAST_WORDS = new Set(['derniere', 'dernier']);
const QUERY_WORDS = new Set(['combien', 'solde', 'consulte', 'consulter', 'quel', 'quelle', 'total', 'montre', 'montrer', 'reste']);
const ADD_VERBS = new Set([
  'ajoute', 'ajouter', 'enregistre', 'enregistrer', 'depense', 'depenser', 'paye', 'payer', 'achete', 'acheter',
  'recu', 'recue', 'recevoir', 'gagne', 'gagner', 'donne', 'donner', 'entree',
]);
const EXPENSE_WORDS = new Set(['depense', 'depenser', 'paye', 'payer', 'achete', 'acheter']);
const INCOME_WORDS = new Set(['recu', 'recue', 'recevoir', 'gagne', 'gagner', 'donne', 'donner', 'entree', 'salaire']);
const INCOME_MOTIFS = new Set(['salaire', 'vente']);

// Espaces : mots qui désignent l'espace (investissement, épargne, dette, personnel).
const SPACE_WORDS = new Map<string, OperationSpace>([
  ['investissement', 'investissement'], ['investir', 'investissement'], ['investi', 'investissement'], ['invest', 'investissement'],
  ['placement', 'investissement'],
  ['epargne', 'epargne'], ['epargner', 'epargne'], ['versement', 'epargne'], ['verse', 'epargne'],
  ['dette', 'dette'], ['dettes', 'dette'], ['emprunt', 'dette'], ['emprunte', 'dette'], ['pret', 'dette'], ['prete', 'dette'],
  ['rembourse', 'dette'], ['rembourser', 'dette'], ['remboursement', 'dette'], ['mensualite', 'dette'],
  ['personnel', 'personnel'], ['personnelle', 'personnel'], ['perso', 'personnel'],
]);
const SPACE_INCOME = new Set(['revenu', 'recu', 'gagne', 'dividende', 'loyer', 'revente']);
const SPACE_WITHDRAW = new Set(['retrait', 'retirer', 'retire']);
const SPACE_REPAY = new Set(['rembourse', 'rembourser', 'remboursement', 'mensualite', 'interets']);
const SPACE_BORROW = new Set(['emprunt', 'emprunte', 'recu']);

// Sens d'une opération dans un espace : investissement « revenu » = entrée ; épargne « versement » = entrée ;
// dette « emprunt reçu » = entrée, « remboursement » = dépense.
function spaceSense(space: OperationSpace, tokens: string[]): Sense {
  const has = (words: Set<string>) => tokens.some((token) => words.has(token));
  if (space === 'investissement') return has(SPACE_INCOME) ? 'entree' : 'depense';
  if (space === 'epargne') return has(SPACE_WITHDRAW) ? 'depense' : 'entree';
  if (space === 'dette') {
    if (has(SPACE_REPAY)) return 'depense';
    return has(SPACE_BORROW) ? 'entree' : 'depense';
  }
  return 'depense';
}

// Mots sans valeur pour le motif : verbes, articles, prépositions, unités, périodes.
const STOP_WORDS = new Set([
  'ajoute', 'ajouter', 'enregistre', 'enregistrer', 'depense', 'depenser', 'paye', 'payer', 'achete', 'acheter',
  'recu', 'recue', 'recevoir', 'gagne', 'gagner', 'donne', 'donner', 'entree',
  'ai', 'je', 'j', 'a', 'il', 'on', 'm', 'me', 'mon', 'ma', 'mes', 'le', 'la', 'les', 'l', 'un', 'une', 'des', 'du', 'de', 'd',
  'au', 'aux', 'en', 'dans', 'sur', 'pour', 'avec', 'et', 'ce', 'cet', 'cette', 'ca', 'c', 'est',
  'aujourd', 'hui', 'hier', 'avant', 'matin', 'gnf', 'franc', 'francs', 'ci', 'mois', 'semaine', 'jour',
  'combien', 'solde', 'consulte', 'consulter', 'quel', 'quelle', 'total', 'montre', 'montrer', 'reste',
  'ouvre', 'ouvrir', 'va', 'aller', 'affiche', 'afficher', 'supprime', 'supprimer', 'efface', 'effacer',
  'derniere', 'dernier',
  'investissement', 'investir', 'investi', 'invest', 'placement', 'epargne', 'epargner', 'versement', 'verse',
  'dette', 'dettes', 'emprunt', 'emprunte', 'pret', 'prete', 'rembourse', 'rembourser', 'remboursement', 'mensualite',
  'personnel', 'personnelle', 'perso', 'dans', 'mon', 'ma', 'mes',
]);

// Date relative : « avant-hier », « hier », « aujourd'hui », « ce matin ». Par défaut, aujourd'hui.
function findDay(tokens: string[]): { offset: number; consumed: number[] } {
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === 'avant-hier') return { offset: -2, consumed: [i] };
    if (tokens[i] === 'avant' && tokens[i + 1] === 'hier') return { offset: -2, consumed: [i, i + 1] };
    if (tokens[i] === 'hier') return { offset: -1, consumed: [i] };
    if (tokens[i] === 'aujourd' && tokens[i + 1] === 'hui') return { offset: 0, consumed: [i, i + 1] };
    if (tokens[i] === 'matin') return { offset: 0, consumed: [i] };
  }
  return { offset: 0, consumed: [] };
}

function queryPeriod(tokens: string[]): Period {
  if (tokens.includes('semaine')) return 'week';
  if (tokens.includes('mois')) return 'month';
  if (tokens.includes('jour') || tokens.includes('aujourd')) return 'day';
  return 'month';
}

// Surnom demandé : undefined si la phrase n'en demande pas, chaîne vide si le surnom manque.
export function nicknameRequest(text: string): string | undefined {
  const match = NICKNAME.exec(text.trim());
  if (!match) return undefined;
  return match[1].trim().replace(/[.!?,;:]+$/, '').trim().slice(0, NICKNAME_MAX);
}

export function parseUtterance(text: string): Intent {
  const tokens = tokenize(text);
  const has = (words: Set<string>) => tokens.some((token) => words.has(token));

  const nickname = nicknameRequest(text);
  if (nickname !== undefined) return { kind: 'nickname', name: nickname || undefined };
  if (has(HALT_WORDS) && !findAmount(tokens)) return { kind: 'stop' };

  const screen = tokens.map((token) => SCREENS.get(token)).find((item) => item !== undefined);
  if (has(OPEN_VERBS) && screen) return { kind: 'open', route: screen.route, label: screen.label };

  if (has(DELETE_VERBS) && has(LAST_WORDS)) return { kind: 'delete-last' };

  // Une question l'emporte sur une saisie : « combien ai-je dépensé ? » n'ajoute rien.
  if (has(QUERY_WORDS)) return { kind: 'query', period: queryPeriod(tokens) };

  const amount = findAmount(tokens);
  if (!amount && !has(ADD_VERBS)) return { kind: 'unknown' };

  const day = findDay(tokens);
  const consumed = new Set<number>(day.consumed);
  if (amount) for (let i = amount.from; i < amount.to; i++) consumed.add(i);

  const motif = tokens
    .filter((token, index) => !consumed.has(index) && !STOP_WORDS.has(token) && !/^\d+$/.test(token))
    .slice(0, 3)
    .join(' ');

  const space = tokens.map((token) => SPACE_WORDS.get(token)).find((item) => item !== undefined) ?? 'personnel';
  let type: Sense = 'depense';
  if (space !== 'personnel') type = spaceSense(space, tokens);
  else if (!has(EXPENSE_WORDS) && (has(INCOME_WORDS) || INCOME_MOTIFS.has(motif))) type = 'entree';

  const explicit = space !== 'personnel' || has(EXPENSE_WORDS) || has(INCOME_WORDS) || INCOME_MOTIFS.has(motif);
  return { kind: 'add', type, amount: amount?.value, motif, dayOffset: day.offset, space, explicit };
}
