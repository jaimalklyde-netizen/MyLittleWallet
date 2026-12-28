// Tableau de bord du propriétaire (/dev/admin) : lecture de toutes les données. Trois accès, dans cet ordre :
// 1. le lien personnel (/#/dev/admin?cle=…), ouvert une fois : la clé reste sur l'appareil, sans connexion ;
// 2. la session de l'application, si elle appartient au compte administrateur ;
// 3. un code reçu par email (session propre à l'onglet), si aucun des deux n'existe.

import { AuthFailure, normalizeEmail, requestLoginCode, sessionToken } from './auth';
import { apiRequest, ApiError } from './sync/api';

const SESSION_KEY = 'mlw-admin-session';
const LINK_KEY = 'mlw-admin-cle';
const KEY_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
// Serveur gratuit : le réveil peut prendre près d'une minute.
const LOAD_TIMEOUT_MS = 70_000;

export interface AdminSession {
  email: string;
  token: string;
}

/** link : lien personnel ; app : session de l'application ; code : session ouverte par code dans cet onglet. */
export type AdminAccess = { kind: 'link'; key: string } | { kind: 'app' | 'code'; token: string };

/** Garde la clé du lien personnel sur l'appareil et la retire de l'adresse affichée. */
export function captureAdminKey(): void {
  const { hash, pathname, search } = window.location;
  if (!hash.startsWith('#/dev/admin?')) return;
  const key = new URLSearchParams(hash.slice(hash.indexOf('?') + 1)).get('cle');
  if (!key) return;
  if (KEY_PATTERN.test(key)) {
    try {
      localStorage.setItem(LINK_KEY, key);
    } catch {
      return; // pas de stockage : la clé reste dans l'adresse, seul moyen de la relire
    }
  }
  window.history.replaceState(window.history.state, '', `${pathname}${search}#/dev/admin`);
}

function readAdminKey(): string | null {
  try {
    const stored = localStorage.getItem(LINK_KEY);
    if (stored) return stored;
  } catch {
    // Stockage refusé : la clé peut encore être dans l'adresse.
  }
  const { hash } = window.location;
  const key = hash.startsWith('#/dev/admin?') ? new URLSearchParams(hash.slice(hash.indexOf('?') + 1)).get('cle') : null;
  return key && KEY_PATTERN.test(key) ? key : null;
}

export function forgetAdminKey(): void {
  try {
    localStorage.removeItem(LINK_KEY);
  } catch {
    // Rien à effacer.
  }
}

/** Accès disponible sur cet appareil, sans rien demander. null : il faut un code. */
export async function findAdminAccess({ skipLink = false } = {}): Promise<AdminAccess | null> {
  captureAdminKey();
  const key = skipLink ? null : readAdminKey();
  if (key) return { kind: 'link', key };
  const opened = readAdminSession();
  if (opened) return { kind: 'code', token: opened.token };
  const token = await sessionToken();
  if (!token) return null;
  try {
    const me = await apiRequest<{ isAdmin: boolean }>('/v1/auth/me', { token, timeoutMs: LOAD_TIMEOUT_MS });
    return me.isAdmin ? { kind: 'app', token } : null;
  } catch (error) {
    // Base arrêtée ou hors ligne : le tableau de bord s'ouvre et affiche la vraie cause. Le serveur vérifie toujours les droits.
    return isUnauthorized(error) ? null : { kind: 'app', token };
  }
}

function credentials(access: AdminAccess): { adminKey?: string; token?: string; timeoutMs: number } {
  return access.kind === 'link' ? { adminKey: access.key, timeoutMs: LOAD_TIMEOUT_MS } : { token: access.token, timeoutMs: LOAD_TIMEOUT_MS };
}

export interface AccountData {
  transactions: Record<string, unknown>[];
  budgets: Record<string, unknown>[];
  mashia: { kind: string; row: Record<string, unknown> }[];
  records: { store: string; id: string; updatedAt: string; deletedAt: string | null; payload: Record<string, unknown> }[];
  profile: { updatedAt: string; payload: Record<string, unknown> } | null;
}

export interface AdminAccount {
  id: string;
  email: string;
  creeLe: string;
  dernierRappel: string | null;
  abonnementsPush: number;
  sessions: { ouverteLe: string; vueLe: string; active: boolean }[];
  donnees: AccountData;
}

export interface AdminTelemetry {
  dernierEvenement: string | null;
  parJour: { jour: string; total: number }[];
  parType: Record<string, number>;
  codes: { email: string; usage: string; demandeLe: string; utilise: boolean; essais: number }[];
}

export interface AdminData {
  serverTime: string;
  comptes: AdminAccount[];
  telemetrie: AdminTelemetry;
}

export interface QueuedEmail {
  id: string;
  type: string;
  destinataire: string;
  objet: string;
  statut: string;
  essais: number;
  recu: string | null;
  creeLe: string;
  envoyeLe: string | null;
  erreur: string | null;
}

export interface SentEmail {
  id: string;
  destinataire: string;
  objet: string;
  date: string;
  etats: string[];
}

export interface AdminEmails {
  /** null : la base ne répond pas. */
  file: QueuedEmail[] | null;
  brevo: { disponible: boolean; jours: number; incomplet: boolean; emails: SentEmail[] };
}

export interface AiModelStatus {
  provider: string;
  available: boolean;
  breakerOpen: boolean;
  quotaCooldown: boolean;
  lastStatus: string | null;
}

export interface AdminMetrics {
  version: string;
  serverTime: string;
  startedAt: string;
  comptes: { total: number; sessionsActives: number; codesAujourdhui: number };
  donnees: { transactions: number; mashia: number; budgets: number; evenements: number };
  emails: { actif: boolean; statuts: Record<string, number>; envoyesAujourdhui: number; quotaJournalier: number; seuilAlerte: number };
  push: { actif: boolean; abonnements: number };
  ia: Record<string, AiModelStatus>;
}

export type QuotaLevel = 'ok' | 'alerte' | 'plein';

export function readAdminSession(): AdminSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as AdminSession) : null;
  } catch {
    return null;
  }
}

function saveAdminSession(session: AdminSession): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Pas de stockage : la session tient le temps de l'onglet en mémoire seulement.
  }
}

export function clearAdminSession(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Rien à effacer.
  }
}

/** Demande un code. Le serveur répond de la même façon pour toute autre adresse : rien n'est envoyé ailleurs. */
export async function sendAdminCode(email: string): Promise<{ devCode?: string }> {
  return requestLoginCode(email, 'admin');
}

export async function verifyAdminCode(email: string, code: string): Promise<AdminSession> {
  const response = await apiRequest<{ token: string; user: { email: string; isAdmin: boolean } }>('/v1/auth/otp/verify', {
    method: 'POST',
    body: { email: normalizeEmail(email), code: code.trim(), purpose: 'admin' },
  });
  if (!response.user.isAdmin) throw new ApiError(403);
  const session = { email: response.user.email, token: response.token };
  saveAdminSession(session);
  return session;
}

export function loadAdminMetrics(access: AdminAccess): Promise<AdminMetrics> {
  return apiRequest<AdminMetrics>('/v1/admin/metrics', credentials(access));
}

export function loadAdminData(access: AdminAccess): Promise<AdminData> {
  return apiRequest<AdminData>('/v1/admin/data', credentials(access));
}

export function loadAdminEmails(access: AdminAccess): Promise<AdminEmails> {
  return apiRequest<AdminEmails>('/v1/admin/emails', credentials(access));
}

/** Ferme la session côté serveur (si joignable) puis efface celle de l'onglet. */
export async function endAdminSession(token: string): Promise<void> {
  try {
    await apiRequest<{ ok: boolean }>('/v1/auth/logout', { method: 'POST', token, timeoutMs: 4_000 });
  } catch {
    // Hors ligne : la session expirera côté serveur.
  } finally {
    clearAdminSession();
  }
}

export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.status === 403);
}

/** Le serveur répond, mais pas sa base (quota gratuit du mois atteint, par exemple). */
export function isDatabaseDown(error: unknown): boolean {
  return error instanceof ApiError && error.status === 503;
}

const CODE_MESSAGES: Record<string, string> = {
  invalid_email: 'Adresse email invalide.',
  not_configured: 'Serveur non configuré.',
  too_many: 'Trop de demandes. Réessayez dans un quart d’heure.',
  send_failed: 'Envoi du code impossible pour l’instant.',
  offline: 'Serveur injoignable. Vérifiez la connexion.',
};

export function adminErrorMessage(error: unknown): string {
  if (error instanceof AuthFailure) return CODE_MESSAGES[error.reason] ?? 'Une erreur est survenue.';
  if (error instanceof ApiError) {
    if (error.status === 0) return 'Serveur non configuré.';
    if (error.status === 401 || error.status === 403) return 'Code incorrect ou expiré.';
    if (error.status === 429) return 'Trop d’essais. Demandez un nouveau code.';
    return 'Le serveur n’a pas répondu comme prévu.';
  }
  return 'Serveur injoignable. Vérifiez la connexion.';
}

// Niveau du quota d'emails : seuil d'alerte (CLAUDE.md du dépôt) puis quota atteint.
export function quotaLevel(sent: number, quota: number, warning: number): QuotaLevel {
  if (sent >= quota) return 'plein';
  if (sent >= warning) return 'alerte';
  return 'ok';
}

export function percent(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((part / whole) * 100)));
}

export function yesNo(value: boolean): string {
  return value ? 'Oui' : 'Non';
}
