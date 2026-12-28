// Versions et compatibilité. Trois éléments évoluent séparément :
// - l'interface web, servie par Cloudflare (identifiant de build, niveau WEB_LEVEL) ;
// - l'application Android installée (versionName et versionCode) ;
// - le serveur (apiLevel, renvoyé par /v1/health).
import { apiRequest, apiUrlConfigured } from './sync/api';
import { nativeVersion } from './native';

/** Niveau de l'interface. À augmenter quand le serveur doit pouvoir refuser les interfaces plus anciennes. */
export const WEB_LEVEL = 1;
/** Plus ancienne application Android (versionCode) avec laquelle cette interface fonctionne. */
export const MIN_NATIVE_BUILD = 1;
/** Plus ancien serveur avec lequel cette interface fonctionne. */
export const MIN_API_LEVEL = 1;

export const WEB_VERSION = __WEB_VERSION__;

const FEED_URL = (import.meta.env.VITE_UPDATE_FEED as string | undefined) || 'https://jaimalklyde-netizen.github.io/MyLittleWallet/version.json';
const APK_PREFIX = 'https://github.com/jaimalklyde-netizen/MyLittleWallet/releases/download/';
const LATER_KEY = 'mlw-update-later';
const LATER_MS = 24 * 3_600_000;
const CHECK_EVERY_MS = 6 * 3_600_000;

export interface NativeRelease {
  versionCode: number;
  versionName: string;
  notes: string[];
  apkUrl: string;
}

// Lit version.json. Toute donnée inattendue est refusée : l'adresse de l'APK doit être celle des releases du projet.
export function parseRelease(raw: unknown): NativeRelease | null {
  const native = (raw as { native?: Partial<NativeRelease> } | null)?.native;
  if (!native || !Number.isInteger(native.versionCode) || (native.versionCode ?? 0) <= 0) return null;
  if (typeof native.versionName !== 'string' || typeof native.apkUrl !== 'string' || !native.apkUrl.startsWith(APK_PREFIX)) return null;
  const notes = Array.isArray(native.notes) ? native.notes.filter((note): note is string => typeof note === 'string') : [];
  return { versionCode: native.versionCode as number, versionName: native.versionName, notes, apkUrl: native.apkUrl };
}

export type Compatibility = 'ok' | 'web-too-old' | 'native-too-old' | 'api-too-old';

// Un serveur qui n'annonce pas encore ses niveaux est au niveau 1.
export function compatibility(input: { nativeBuild?: number; apiLevel?: number; minWebLevel?: number }, web = { level: WEB_LEVEL, minNative: MIN_NATIVE_BUILD, minApi: MIN_API_LEVEL }): Compatibility {
  if ((input.minWebLevel ?? 1) > web.level) return 'web-too-old';
  if (input.nativeBuild !== undefined && input.nativeBuild < web.minNative) return 'native-too-old';
  if (input.apiLevel !== undefined && input.apiLevel < web.minApi) return 'api-too-old';
  return 'ok';
}

export interface VersionState {
  native: { name: string; build: number } | null;
  release: NativeRelease | null;
  apiLevel?: number;
  compatibility: Compatibility;
  /** Dernière recherche d'une version Android : réussie, échouée, ou pas encore faite. */
  check: 'none' | 'ok' | 'failed';
}

let state: VersionState = { native: null, release: null, compatibility: 'ok', check: 'none' };
let checkedAt = 0;
const listeners = new Set<() => void>();

export function getVersions(): VersionState {
  return state;
}

export function subscribeVersions(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function updateAvailable(current: VersionState = state): NativeRelease | null {
  return current.native && current.release && current.release.versionCode > current.native.build ? current.release : null;
}

async function fetchRelease(): Promise<NativeRelease | null> {
  const response = await fetch(FEED_URL, { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`version.json : ${response.status}`);
  return parseRelease(await response.json());
}

// Relit les versions, au plus toutes les 6 heures sauf demande explicite. Hors ligne : l'état connu est gardé.
export async function checkVersions(force = false): Promise<void> {
  if (!force && Date.now() - checkedAt < CHECK_EVERY_MS) return;
  checkedAt = Date.now();
  const native = await nativeVersion().catch(() => null);
  const [release, health] = await Promise.all([
    native ? fetchRelease().catch(() => undefined) : Promise.resolve(null),
    apiUrlConfigured()
      ? apiRequest<{ apiLevel?: number; minWebLevel?: number }>('/v1/health', { timeoutMs: 60_000 }).catch(() => undefined)
      : Promise.resolve(undefined),
  ]);
  if (release === undefined) checkedAt = 0; // échec : nouvel essai à la prochaine reprise
  const apiLevel = health?.apiLevel ?? state.apiLevel;
  state = {
    native,
    release: release === undefined ? state.release : release,
    apiLevel,
    compatibility: compatibility({ nativeBuild: native?.build, apiLevel, minWebLevel: health?.minWebLevel }),
    check: release === undefined ? 'failed' : 'ok',
  };
  listeners.forEach((listener) => listener());
}

// « Plus tard » : la même version n'est pas reproposée avant 24 heures.
export function postponeUpdate(versionCode: number, now = Date.now()): void {
  localStorage.setItem(LATER_KEY, JSON.stringify({ versionCode, until: now + LATER_MS }));
}

export function isPostponed(versionCode: number, now = Date.now()): boolean {
  try {
    const later = JSON.parse(localStorage.getItem(LATER_KEY) ?? 'null') as { versionCode: number; until: number } | null;
    return later !== null && later.versionCode === versionCode && now < later.until;
  } catch {
    return false;
  }
}
