import { db } from '../db';
import { isNativeApp } from './native';
import { setTransactionLocation, type TransactionLocation } from './transactions';

// Localisation des opérations : à la demande (bouton), ou automatique si l'utilisateur a donné son accord.
// Jamais bloquante : un refus, un délai dépassé ou un appareil sans GPS n'empêchent pas la saisie.

export const GEO_TIMEOUT_MS = 10_000;
const GEO_MAX_AGE_MS = 5 * 60_000;

export type GeoFailure = 'unsupported' | 'denied' | 'timeout' | 'unavailable';

export const GEO_MESSAGES: Record<GeoFailure, string> = {
  unsupported: 'Ce navigateur ne donne pas la position.',
  denied: isNativeApp()
    ? 'Position refusée : autorise la localisation dans Réglages du téléphone, Applications, MyLittleWallet.'
    : 'Position refusée : autorisez la localisation pour ce site dans le navigateur.',
  timeout: 'Position introuvable à temps. Réessayez en un endroit dégagé.',
  unavailable: 'Position indisponible sur cet appareil.',
};

export class GeoError extends Error {
  readonly reason: GeoFailure;

  constructor(reason: GeoFailure) {
    super(reason);
    this.reason = reason;
    this.name = 'GeoError';
  }
}

// Codes de GeolocationPositionError (constantes du standard).
const PERMISSION_DENIED = 1;
const POSITION_TIMEOUT = 3;

// Position actuelle, coordonnées arrondies au décimètre près (6 décimales). Rejette une GeoError.
export function getPosition(timeoutMs = GEO_TIMEOUT_MS): Promise<TransactionLocation> {
  const geo = typeof navigator === 'undefined' ? undefined : navigator.geolocation;
  if (!geo) return Promise.reject(new GeoError('unsupported'));
  return new Promise<TransactionLocation>((resolve, reject) => {
    geo.getCurrentPosition(
      (position) =>
        resolve({
          lat: Number(position.coords.latitude.toFixed(6)),
          lon: Number(position.coords.longitude.toFixed(6)),
          accuracy: Math.round(position.coords.accuracy),
        }),
      (error) => {
        const reason: GeoFailure =
          error.code === PERMISSION_DENIED ? 'denied' : error.code === POSITION_TIMEOUT ? 'timeout' : 'unavailable';
        reject(new GeoError(reason));
      },
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: GEO_MAX_AGE_MS },
    );
  });
}

// Localise une opération déjà enregistrée, à la demande. Renvoie « saved » ou la raison de l'échec, sans lever d'erreur.
export async function locateTransaction(id: string): Promise<'saved' | GeoFailure> {
  try {
    const location = await getPosition();
    await setTransactionLocation(id, location);
    return 'saved';
  } catch (error) {
    return error instanceof GeoError ? error.reason : 'unavailable';
  }
}

// Localisation automatique : seulement si l'utilisateur a donné son accord (onboarding ou réglages).
// Appelée après l'enregistrement : la saisie n'attend jamais la position.
export async function locateIfConsented(id: string): Promise<void> {
  const profile = await db.profile.get('me');
  if (!profile?.locationConsent) return;
  await locateTransaction(id);
}
