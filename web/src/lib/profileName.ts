// Prénom affiché sur l'accueil, dans l'ordre : prénom enregistré, prénom proposé par l'IA pour cette adresse,
// prénom déduit localement de l'adresse (repli quand l'IA est indisponible). Seule la partie avant « @ » part vers l'IA.

const SEPARATORS = /[._+-]+/;
const WORD = /^\p{L}{2,}$/u;

/** Partie de l'adresse avant « @ », sans espaces. Chaîne vide si l'adresse n'est pas exploitable. */
export function localPartOf(email?: string): string {
  if (!email || !email.includes('@')) return '';
  return (email.split('@')[0] ?? '').trim();
}

export function nameFromEmail(email?: string): string {
  const local = localPartOf(email);
  if (!local) return '';
  const first = local
    .split(SEPARATORS)
    .map((part) => part.replace(/\d+/g, ''))
    .find((part) => WORD.test(part));
  if (!first) return '';
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

/** Prénom proposé par l'IA, valable seulement pour l'adresse qui a servi à le demander. */
export interface NameSuggestion {
  name: string;
  forEmail: string;
}

export function displayName(firstName: string | undefined, email: string | undefined, suggestion?: NameSuggestion): string {
  if (firstName?.trim()) return firstName.trim();
  if (suggestion && email && suggestion.forEmail === email && suggestion.name) return suggestion.name;
  return nameFromEmail(email);
}
