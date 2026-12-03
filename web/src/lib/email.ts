// Validation légère d'adresse email (le serveur refait la même vérification).
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function isValidEmail(address: string): boolean {
  const value = address.trim();
  return value.length <= 254 && EMAIL_RE.test(value);
}
