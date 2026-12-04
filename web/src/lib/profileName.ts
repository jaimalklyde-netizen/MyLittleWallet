// Prénom affiché sur l'accueil. Sans prénom enregistré, il est déduit de l'adresse du compte (partie avant « @ »).
// Calcul local : l'adresse ne quitte pas l'appareil pour cela.

const SEPARATORS = /[._+-]+/;
const WORD = /^\p{L}{2,}$/u;

export function nameFromEmail(email?: string): string {
  if (!email || !email.includes('@')) return '';
  const local = email.split('@')[0] ?? '';
  const first = local
    .split(SEPARATORS)
    .map((part) => part.replace(/\d+/g, ''))
    .find((part) => WORD.test(part));
  if (!first) return '';
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

/** Prénom enregistré, sinon prénom déduit de l'adresse du compte, sinon chaîne vide. */
export function displayName(firstName: string | undefined, email: string | undefined): string {
  return firstName?.trim() || nameFromEmail(email);
}
