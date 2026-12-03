// Moteur de synchronisation (cahier, section 14).
// - La file se vide quand un appel de contrôle réussit : le réseau « en ligne » du navigateur ne suffit pas.
// - Idempotence : chaque événement porte un UUID, le serveur ignore les doublons.
// - Relances : 5 s, 15 s, 1 min, 5 min, 15 min, puis toutes les 15 min.
// - Aucun message d'erreur bloquant : l'état est seulement affiché discrètement.

import { db } from '../../db';
import { apiRequest, apiUrlConfigured, ApiError } from './api';
import { ensureDeviceToken } from './device';

export interface Features {
  email: boolean;
  ai: boolean;
  sheets: boolean;
}

export type SyncStatus = 'off' | 'idle' | 'waking' | 'offline' | 'syncing' | 'refused' | 'unconfigured';

export interface SyncSnapshot {
  status: SyncStatus;
  features: Features | null;
}

interface HealthResponse {
  ok: boolean;
  auth: boolean;
  features: Features;
}

interface SyncResponse {
  accepted: string[];
  rejected: { id: string; reason: string }[];
}

interface JobResponse {
  status: 'queued' | 'sent' | 'failed' | 'disabled';
  sentAt: string | null;
}

export const RETRY_DELAYS_MS: readonly number[] = [5_000, 15_000, 60_000, 300_000, 900_000];
export const BATCH_SIZE = 100;
const WAKING_AFTER_MS = 3_000;
const HEALTH_TIMEOUT_MS = 20_000;

// Délai avant la prochaine tentative après « failures » échecs consécutifs.
export function retryDelay(failures: number): number {
  const index = Math.min(Math.max(failures, 1), RETRY_DELAYS_MS.length) - 1;
  return RETRY_DELAYS_MS[index];
}

let snapshot: SyncSnapshot = { status: apiUrlConfigured() ? 'idle' : 'off', features: null };
const listeners = new Set<() => void>();
let failures = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | undefined;

export function getSyncSnapshot(): SyncSnapshot {
  return snapshot;
}

export function subscribeSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function publish(next: SyncSnapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

function scheduleRetry(): void {
  clearTimeout(timer);
  timer = setTimeout(() => void requestSync(), retryDelay(failures));
}

// Lance une synchronisation, ou attend celle qui tourne déjà.
export function requestSync(): Promise<void> {
  if (!apiUrlConfigured()) {
    if (snapshot.status !== 'off') publish({ status: 'off', features: null });
    return Promise.resolve();
  }
  if (!running) {
    running = runSync().finally(() => {
      running = undefined;
    });
  }
  return running;
}

async function runSync(): Promise<void> {
  const token = await ensureDeviceToken();
  const waking = setTimeout(() => publish({ status: 'waking', features: snapshot.features }), WAKING_AFTER_MS);
  let health: HealthResponse;
  try {
    health = await apiRequest<HealthResponse>('/v1/health', { timeoutMs: HEALTH_TIMEOUT_MS });
  } catch {
    clearTimeout(waking);
    failures += 1;
    publish({ status: 'offline', features: snapshot.features });
    scheduleRetry();
    return;
  }
  clearTimeout(waking);
  if (!health.auth) {
    publish({ status: 'unconfigured', features: health.features });
    return;
  }
  publish({ status: 'syncing', features: health.features });
  try {
    await ensureRegistered(token);
    await flushOutbox(token);
    await refreshReceipts(token);
    await db.profile.update('me', { lastSyncAt: new Date().toISOString() });
    failures = 0;
    publish({ status: 'idle', features: health.features });
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      publish({ status: 'refused', features: health.features });
      return;
    }
    failures += 1;
    publish({ status: 'offline', features: health.features });
    scheduleRetry();
  }
}

async function ensureRegistered(token: string): Promise<void> {
  const profile = await db.profile.get('me');
  if (profile?.deviceRegistered) return;
  await apiRequest<{ ok: boolean }>('/v1/device/register', { method: 'POST', token });
  await db.profile.update('me', { deviceRegistered: true });
}

async function flushOutbox(token: string): Promise<void> {
  for (;;) {
    const pending = await db.outbox.where('status').equals('pending').sortBy('seq');
    const batch = pending.slice(0, BATCH_SIZE);
    if (batch.length === 0) return;
    const response = await apiRequest<SyncResponse>('/v1/sync/events', {
      method: 'POST',
      token,
      body: {
        events: batch.map((event) => ({
          id: event.id,
          entity: event.entity,
          operation: event.operation,
          payload: event.payload,
          createdAt: event.createdAt,
        })),
      },
    });
    const accepted = new Set(response.accepted);
    const rejected = new Set(response.rejected.map((item) => item.id));
    const handled = batch.filter((event) => accepted.has(event.id) || rejected.has(event.id));
    if (handled.length === 0) throw new Error('reponse_serveur_incoherente');

    await db.transaction('rw', db.outbox, async () => {
      const done = handled.filter((event) => accepted.has(event.id)).map((event) => event.seq as number);
      await db.outbox.bulkDelete(done);
      for (const event of handled.filter((item) => rejected.has(item.id))) {
        await db.outbox.update(event.seq as number, { status: 'failed' });
      }
    });

    for (const event of handled) {
      if (!accepted.has(event.id) || event.entity !== 'transaction') continue;
      const transactionId = String(event.payload.id ?? '');
      const stillPending = await db.outbox
        .where('status')
        .equals('pending')
        .filter((item) => item.entity === 'transaction' && item.payload.id === transactionId)
        .count();
      if (stillPending === 0 && transactionId) {
        await db.transactions.update(transactionId, { syncStatus: 'synced' });
      }
    }
  }
}

// Met à jour l'état des reçus en attente d'envoi. Un 404 : le serveur n'a pas encore reçu l'événement.
async function refreshReceipts(token: string): Promise<void> {
  const waiting = await db.transactions
    .filter((tx) => Boolean(tx.receiptJobId) && (tx.receiptStatus === undefined || tx.receiptStatus === 'queued'))
    .toArray();
  for (const tx of waiting) {
    const job = await fetchJob(token, tx.receiptJobId ?? '');
    if (!job) continue;
    await db.transactions.update(tx.id, {
      receiptStatus: job.status,
      receiptSent: job.status === 'sent',
      receiptSentAt: job.sentAt ?? undefined,
    });
  }
  // Reçus de vente Mashia : même suivi, sur la table des ventes.
  const sales = await db.mashiaSales
    .filter((sale) => Boolean(sale.receiptJobId) && (sale.receiptStatus === undefined || sale.receiptStatus === 'queued'))
    .toArray();
  for (const sale of sales) {
    const job = await fetchJob(token, sale.receiptJobId ?? '');
    if (!job) continue;
    await db.mashiaSales.update(sale.id, {
      receiptStatus: job.status,
      receiptSentAt: job.sentAt ?? undefined,
    });
  }
}

// Un 404 : le serveur n'a pas encore reçu l'événement ; on réessaiera au prochain cycle.
async function fetchJob(token: string, jobId: string): Promise<JobResponse | undefined> {
  try {
    return await apiRequest<JobResponse>(`/v1/email/jobs/${encodeURIComponent(jobId)}`, { token });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return undefined;
    throw error;
  }
}

// Réservé aux tests : remet le moteur à zéro.
export function resetSyncForTests(): void {
  clearTimeout(timer);
  timer = undefined;
  failures = 0;
  running = undefined;
  snapshot = { status: apiUrlConfigured() ? 'idle' : 'off', features: null };
}
