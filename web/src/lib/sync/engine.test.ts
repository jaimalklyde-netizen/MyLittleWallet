import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../db';
import { configureApiForTests } from './api';
import { enqueueEvent } from './outbox';
import { getSyncSnapshot, requestSync, resetSyncForTests, retryDelay } from './engine';

const API = 'https://api.test';

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

// Serveur simulé : la santé et l'enregistrement répondent toujours, l'envoi suit le scénario du test.
function mockServer(onSync: (events: { id: string }[]) => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.replace(API, '');
    const body = init?.body ? (JSON.parse(String(init.body)) as { events: { id: string }[] }) : undefined;
    if (path === '/v1/health') {
      return jsonResponse({ ok: true, auth: true, features: { email: false, ai: false, sheets: false } });
    }
    if (path === '/v1/device/register') return jsonResponse({ ok: true });
    if (path === '/v1/sync/events' && body) return onSync(body.events);
    return jsonResponse({ detail: 'introuvable' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeAll(() => {
  configureApiForTests(API);
});

beforeEach(async () => {
  await db.outbox.clear();
  await db.profile.clear();
  await db.profile.put({
    id: 'me',
    paymentModes: [],
    onboardingDone: true,
    typicalAmounts: {},
    createdAt: new Date().toISOString(),
    deviceToken: 'a'.repeat(43),
    deviceRegistered: true,
  });
  resetSyncForTests();
});

afterEach(() => {
  resetSyncForTests();
  vi.unstubAllGlobals();
});

describe('délais de relance', () => {
  it('suit la séquence 5 s, 15 s, 1 min, 5 min, 15 min, puis reste à 15 min', () => {
    const delays = [1, 2, 3, 4, 5, 6, 7].map(retryDelay);
    expect(delays).toEqual([5_000, 15_000, 60_000, 300_000, 900_000, 900_000, 900_000]);
  });
});

describe('file d’envoi contre serveur simulé', () => {
  it('retire les événements acceptés et marque les refusés en échec', async () => {
    const acceptedId = await enqueueEvent('budget', 'upsert', { id: 'global', amount: 100000 });
    const rejectedId = await enqueueEvent('budget', 'upsert', { id: 'cat:x', amount: 5 });
    mockServer((events) => {
      expect(events.map((e) => e.id)).toEqual([acceptedId, rejectedId]);
      return jsonResponse({
        accepted: [acceptedId],
        rejected: [{ id: rejectedId, reason: 'donnees_invalides' }],
        serverTime: new Date().toISOString(),
      });
    });

    await requestSync();

    const remaining = await db.outbox.toArray();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).toBe(rejectedId);
    expect(remaining[0].status).toBe('failed');
    expect(getSyncSnapshot().status).toBe('idle');
    expect((await db.profile.get('me'))?.lastSyncAt).toBeDefined();
  });

  it('garde les événements en attente quand le réseau tombe', async () => {
    const id = await enqueueEvent('budget', 'upsert', { id: 'global', amount: 100000 });
    mockServer(() => {
      throw new TypeError('Failed to fetch');
    });

    await requestSync();

    const kept = await db.outbox.where('id').equals(id).first();
    expect(kept?.status).toBe('pending');
    expect(getSyncSnapshot().status).toBe('offline');
  });

  it('s’arrête sans relance quand le serveur refuse l’appareil (403)', async () => {
    const id = await enqueueEvent('budget', 'upsert', { id: 'global', amount: 100000 });
    mockServer(() => jsonResponse({ detail: 'appareil_refuse' }, 403));

    await requestSync();

    expect(getSyncSnapshot().status).toBe('refused');
    expect((await db.outbox.where('id').equals(id).first())?.status).toBe('pending');
  });
});
