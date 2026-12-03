// Tableau de bord administrateur (/dev/admin). Session propre à l'onglet (sessionStorage), jamais rattachée à l'appareil :
// l'administrateur ne devient pas « connecté » dans l'application. Le serveur ne renvoie que des compteurs agrégés.

import { AuthFailure, normalizeEmail, requestLoginCode } from './auth';
import { apiRequest, ApiError } from './sync/api';

const SESSION_KEY = 'mlw-admin-session';

export interface AdminSession {
  email: string;
  token: string;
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

export function loadAdminMetrics(token: string): Promise<AdminMetrics> {
  return apiRequest<AdminMetrics>('/v1/admin/metrics', { token });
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
