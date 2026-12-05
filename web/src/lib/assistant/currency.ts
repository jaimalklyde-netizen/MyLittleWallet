// Conversion des montants en devise étrangère (dollars, euros) vers le franc guinéen, avant toute réponse.
// Taux indicatifs codés ici : à mettre à jour avant usage réel. Aucun appel réseau.

export type ForeignCurrency = 'USD' | 'EUR';

/** GNF pour une unité de devise (taux indicatif). */
export const RATES_TO_GNF: Record<ForeignCurrency, number> = { USD: 8_600, EUR: 10_000 };

export interface Conversion {
  amount: number;
  currency: ForeignCurrency;
  gnf: number;
  rate: number;
}

// « $1000 », « 1 000 $ », « 1000 dollars », « 500 euros », « 20 € », « 2 000 usd ».
const PATTERN =
  /(\$|€)\s*(\d[\d\s.,]*\d|\d)|(\d[\d\s.,]*\d|\d)\s*(\$|€|usd|dollars?|eur|euros?)(?!\p{L})/iu;

// Phrase qui demande une conversion, sans action d'enregistrement : la réponse est seulement le calcul.
const ASKS_CONVERSION = /convert|équivau|equivau|combien.*(gnf|franc)|en (gnf|francs?)\b|ça fait|ca fait|\bvaut\b/i;
const ACTION_VERB =
  /ajout|enregistr|depens|pay|achet|recu|reçu|verse|invest|placement|rembours|emprunt|retir|gagn|donn|mets|mettre|acquis|prêt|pret/i;

function currencyOf(symbol: string): ForeignCurrency {
  const value = symbol.toLowerCase();
  return value === '€' || value.startsWith('eur') ? 'EUR' : 'USD';
}

/** Repère un montant en dollars ou en euros dans la phrase, et le remplace par son équivalent en GNF. */
export function convertForeign(text: string): { text: string; conversion: Conversion } | undefined {
  const match = PATTERN.exec(text);
  if (!match) return undefined;
  const amountText = match[2] ?? match[3] ?? '';
  const symbol = match[1] ?? match[4] ?? '';
  // Séparateurs de milliers ignorés : « 1.000 » et « 1 000 » valent 1 000.
  const amount = Number(amountText.replace(/[\s.,]/g, ''));
  if (!Number.isFinite(amount) || amount <= 0) return undefined;
  const currency = currencyOf(symbol);
  const rate = RATES_TO_GNF[currency];
  const gnf = Math.round(amount * rate);
  const rewritten = `${text.slice(0, match.index)} ${gnf} ${text.slice(match.index + match[0].length)}`;
  return { text: rewritten, conversion: { amount, currency, gnf, rate } };
}

/** La phrase demande seulement un calcul (« combien fait 1000 dollars en GNF ? »), sans enregistrer. */
export function isConversionOnly(text: string): boolean {
  return ASKS_CONVERSION.test(text) && !ACTION_VERB.test(text);
}

function plain(value: number): string {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** Ligne affichée avant la réponse : montant d'origine, équivalent en GNF, taux utilisé. */
export function conversionNote(conversion: Conversion): string {
  const unit = conversion.currency === 'EUR' ? 'EUR' : 'USD';
  return `💱 ${plain(conversion.amount)} ${unit} ≈ ${plain(conversion.gnf)} GNF (taux indicatif : 1 ${unit} = ${plain(conversion.rate)} GNF).`;
}
