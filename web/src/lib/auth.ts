// Compte : connexion par code reçu par email, session gardée sur l'appareil, déconnexion.
// La déconnexion garde le compte, les données et les réglages sur l'appareil : on reprend là où on s'était arrêté.
// Changer de compte sur un même appareil efface les données locales, uniquement si tout a été envoyé.

import { db } from '../db';
import { seedDefaults } from '../seed';
import { requestSync } from './sync/engine';
import { apiRequest, ApiError, apiUrlConfigured } from './sync/api';

export type AccountError = 'pending' | 'invalid_email' | 'bad_code' | 'too_many' | 'send_failed' | 'not_configured' | 'offline';

export class AuthFailure extends Error {
  readonly reason: AccountError;

  constructor(reason: AccountError) {
    super(reason);
    this.reason = reason;
    this.name = 'AuthFailure';
  }
}

export interface CodeRequest {
  expiresInSeconds: number;
  /** Renseigné seulement en développement local (DEV_OTP_ECHO). */
  devCode?: string;
}

interface VerifyResponse {
  token: string;
  user: { email: string; isAdmin: boolean };
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function sessionToken(): Promise<string | undefined> {
  return (await db.profile.get('me'))?.sessionToken;
}

export async function hasSession(): Promise<boolean> {
  return Boolean(await sessionToken());
}

function toFailure(error: unknown, when: 'request' | 'verify'): AuthFailure {
  if (error instanceof AuthFailure) return error;
  if (error instanceof ApiError) {
    if (error.status === 0) return new AuthFailure('not_configured');
    if (error.status === 400) return new AuthFailure('invalid_email');
    if (error.status === 401 || error.status === 403) return new AuthFailure('bad_code');
    if (error.status === 429) return new AuthFailure(when === 'verify' ? 'bad_code' : 'too_many');
    return new AuthFailure('send_failed');
  }
  return new AuthFailure('offline');
}

export async function requestLoginCode(email: string, purpose: 'login' | 'admin' = 'login'): Promise<CodeRequest> {
  if (!apiUrlConfigured()) throw new AuthFailure('not_configured');
  const address = normalizeEmail(email);
  if (!EMAIL_PATTERN.test(address)) throw new AuthFailure('invalid_email');
  try {
    return await apiRequest<CodeRequest>('/v1/auth/otp/request', { method: 'POST', body: { email: address, purpose } });
  } catch (error) {
    throw toFailure(error, 'request');
  }
}

// Vérifie le code, ouvre la session, rattache le compte à l'appareil et relit le serveur.
export async function verifyLoginCode(email: string, code: string, purpose: 'login' | 'admin' = 'login'): Promise<{ email: string; isAdmin: boolean }> {
  const address = normalizeEmail(email);
  let response: VerifyResponse;
  try {
    response = await apiRequest<VerifyResponse>('/v1/auth/otp/verify', { method: 'POST', body: { email: address, code: code.trim(), purpose } });
  } catch (error) {
    throw toFailure(error, 'verify');
  }
  await attachAccount(response.user.email, response.token);
  return response.user;
}

// Rattache l'appareil au compte. Un autre compte que le précédent : données locales effacées (si tout est envoyé).
async function attachAccount(email: string, token: string): Promise<void> {
  const profile = await db.profile.get('me');
  const previous = profile?.accountEmail;
  if (previous && previous !== email) {
    const pending = await db.outbox.where('status').equals('pending').count();
    if (pending > 0) throw new AuthFailure('pending');
    await resetLocalData();
  }
  await db.profile.update('me', { accountEmail: email, sessionToken: token });
  // Relecture immédiate : un nouvel appareil reçoit les données et les réglages du compte.
  await requestSync({ pull: true });
}

// Délai maximal d'attente réseau pendant la déconnexion : hors ligne, on ne doit pas rester bloqué.
export const LOGOUT_NETWORK_LIMIT_MS = 4_000;

// Attend au plus « ms », sans jamais rejeter : la déconnexion continue quoi qu'il arrive.
function settleWithin(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([work.then(() => undefined, () => undefined), limit]).finally(() => clearTimeout(timer));
}

// Reconnexion possible ? Elle passe par la base du serveur : tant que celle-ci est coupée, se déconnecter ferme l'accès
// aux données de l'appareil. /v1/auth/me lit la base, contrairement à /v1/health.
export async function canSignBackIn(): Promise<boolean> {
  try {
    await apiRequest('/v1/auth/me', { token: await sessionToken(), timeoutMs: 10_000 });
    return true;
  } catch (error) {
    return error instanceof ApiError && error.status > 0 && error.status < 500;
  }
}

// Déconnexion : envoi de ce qui reste, révocation de la session sur le serveur, jeton retiré de l'appareil.
// Les appels réseau sont bornés : hors ligne, la session expirera côté serveur et le jeton est retiré de l'appareil.
export async function logout(): Promise<void> {
  const token = await sessionToken();
  if (token) {
    await settleWithin(requestSync(), LOGOUT_NETWORK_LIMIT_MS);
    await settleWithin(
      apiRequest<{ ok: boolean }>('/v1/auth/logout', { method: 'POST', token, timeoutMs: LOGOUT_NETWORK_LIMIT_MS }),
      LOGOUT_NETWORK_LIMIT_MS,
    );
  }
  await db.profile.update('me', { sessionToken: undefined });
}

// Efface les données locales pour un autre compte. Le thème (préférence d'affichage) reste.
export async function resetLocalData(): Promise<void> {
  await db.transaction(
    'rw',
    [db.profile, db.categories, db.transactions, db.outbox, db.lexicon, db.budgets, db.budgetAlerts, db.alertStates,
      db.mashiaProducts, db.mashiaSales, db.mashiaPurchases, db.mashiaCharges, db.mashiaWithdrawals, db.assistantMessages],
    async () => {
      await db.categories.clear();
      await db.transactions.clear();
      await db.outbox.clear();
      await db.lexicon.clear();
      await db.budgets.clear();
      await db.budgetAlerts.clear();
      await db.alertStates.clear();
      await db.mashiaProducts.clear();
      await db.mashiaSales.clear();
      await db.mashiaPurchases.clear();
      await db.mashiaCharges.clear();
      await db.mashiaWithdrawals.clear();
      await db.assistantMessages.clear();
      await db.profile.clear();
      await db.profile.put({
        id: 'me',
        paymentModes: ['Espèces', 'Orange Money', 'MTN MoMo', 'Autre'],
        onboardingDone: false,
        typicalAmounts: {},
        createdAt: new Date().toISOString(),
      });
    },
  );
  await seedDefaults();
}
