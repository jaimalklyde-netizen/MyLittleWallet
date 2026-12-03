import { normalizeMotif } from '../normalize';

// Montants en chiffres et en lettres françaises (cahier, section 10). Hors ligne, sans IA.
// Les tirets sont découpés : « vingt-cinq » devient « vingt cinq ».

const UNITS = new Map<string, number>([
  ['un', 1], ['une', 1], ['deux', 2], ['trois', 3], ['quatre', 4], ['cinq', 5], ['six', 6], ['sept', 7], ['huit', 8], ['neuf', 9],
  ['dix', 10], ['onze', 11], ['douze', 12], ['treize', 13], ['quatorze', 14], ['quinze', 15], ['seize', 16],
  ['vingt', 20], ['vingts', 20], ['trente', 30], ['quarante', 40], ['cinquante', 50], ['soixante', 60],
]);

const MULTIPLIERS = new Map<string, number>([
  ['mille', 1_000], ['million', 1_000_000], ['millions', 1_000_000], ['milliard', 1_000_000_000], ['milliards', 1_000_000_000],
]);

const WORDS = new Set<string>([...UNITS.keys(), ...MULTIPLIERS.keys(), 'cent', 'cents', 'et']);

// « un » ou « une » ne sont un montant que s'ils accompagnent un autre nombre : « un taxi » ne donne pas 1 GNF.
const ARTICLES = new Set(['un', 'une']);

export interface FoundAmount {
  value: number;
  /** Index du premier jeton du montant. */
  from: number;
  /** Index après le dernier jeton du montant. */
  to: number;
}

export function tokenize(text: string): string[] {
  const tokens = normalizeMotif(text).split(' ').filter(Boolean);
  return tokens.flatMap((token) => {
    if (!token.includes('-')) return [token];
    const parts = token.split('-');
    return parts.every((part) => WORDS.has(part)) ? parts : [token];
  });
}

// Valeur d'une suite de mots numériques. Renvoie undefined si la suite ne contient pas de nombre net.
export function wordsValue(words: string[]): number | undefined {
  let total = 0;
  let chunk = 0;
  let core = false;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (word === 'et') continue;
    if (word === 'quatre' && (words[i + 1] === 'vingt' || words[i + 1] === 'vingts')) {
      chunk += 80;
      core = true;
      i++;
      continue;
    }
    const unit = UNITS.get(word);
    if (unit !== undefined) {
      chunk += unit;
      if (!ARTICLES.has(word)) core = true;
      continue;
    }
    if (word === 'cent' || word === 'cents') {
      chunk = (chunk || 1) * 100;
      core = true;
      continue;
    }
    const multiplier = MULTIPLIERS.get(word);
    if (multiplier !== undefined) {
      total += (chunk || 1) * multiplier;
      chunk = 0;
      core = true;
      continue;
    }
    return undefined;
  }
  return core ? total + chunk : undefined;
}

// Premier montant de la phrase : chiffres (25000, 25 000, 25.000, 25k, 25 mille) ou lettres (vingt-cinq mille).
export function findAmount(tokens: string[]): FoundAmount | undefined {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];

    if (/^\d+$/.test(token)) {
      let value = Number(token);
      let to = i + 1;
      let previousLength = token.length;
      // Groupes de milliers séparés par une espace : « 25 000 », « 1 500 000 ».
      while (previousLength <= 3 && to < tokens.length && /^\d{3}$/.test(tokens[to])) {
        value = value * 1000 + Number(tokens[to]);
        previousLength = 3;
        to++;
      }
      const multiplier = tokens[to];
      if (multiplier === 'mille' || multiplier === 'k') {
        value *= 1000;
        to++;
      } else if (multiplier === 'million' || multiplier === 'millions') {
        value *= 1_000_000;
        to++;
      }
      return { value, from: i, to };
    }

    const shortThousands = /^(\d+)k$/.exec(token);
    if (shortThousands) return { value: Number(shortThousands[1]) * 1000, from: i, to: i + 1 };

    if (WORDS.has(token) && token !== 'et') {
      let to = i;
      while (to < tokens.length && WORDS.has(tokens[to])) to++;
      // Un « et » final n'appartient pas au nombre : « vingt et » donne 20.
      while (to > i && tokens[to - 1] === 'et') to--;
      const value = wordsValue(tokens.slice(i, to));
      if (value !== undefined && value > 0) return { value, from: i, to };
    }
  }
  return undefined;
}
