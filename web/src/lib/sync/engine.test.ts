import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../db';
import { configureApiForTests } from './api';
import { enqueueEvent } from './outbox';
import { getSyncSnapshot, requestSync, resetSyncForTests, retryDelay } from './engine';

const API = 'https://api.test';
const TOKEN = 'a'.repeat(43);

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

interface MockOptions {
  onSync?: (events: { id: string }[]) => Response | Promise<Response>;
  pull?: unknown;
  health?: 'ok' | 'down';
  profilePut?: (body: unknown) => Response;
}

// Serveur simulé : la santé répond, la lecture et les réglages répondent vide, l'envoi suit le scénario du test.
function mockServer(options: MockOptions = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.replace(API, '');
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    if (options.health === 'down' || path === '/v1/health') {
      if (options.health === 'down') throw new TypeError('Failed to fetch');
      return jsonResponse({ ok: true, auth: true, features: { email: false, ai: false, sheets: false } });
    }
    if (path === '/v1/sync/events' && body) {
      if (options.onSync) return options.onSync(body.events as { id: string }[]);
      return jsonResponse({ accepted: [], rejected: [], serverTime: new Date().toISOString() });
    }
    if (path === '/v1/sync/pull') {
      return jsonResponse(options.pull ?? { transactions: [], budgets: [], mashia: [], profile: null, serverTime: new Date().toISOString() });
    }
    if (path === '/v1/sync/profile') {
      return options.profilePut ? options.profilePut(body) : jsonResponse({ saved: true });
    }
    return jsonResponse({ detail: 'introuvable' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function calls(fetchMock: ReturnType<typeof mockServer>, path: string): unknown[][] {
  return fetchMock.mock.calls.filter((call) => String(call[0]).replace(API, '') === path);
}

beforeAll(() => {
  configureApiForTests(API);
});

beforeEach(async () => {
  await db.outbox.clear();
  await db.profile.clear();
  await db.categories.clear();
  await db.profile.put({
    id: 'me',
    paymentModes: [],
    onboardingDone: true,
    typicalAmounts: {},
    createdAt: new Date().toISOString(),
    sessionToken: TOKEN,
    accountEmail: 'compte@example.test',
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

describe('sans session', () => {
  it('n’envoie rien et affiche « connectez-vous » quand aucun compte n’est connecté', async () => {
    await db.profile.update('me', { sessionToken: undefined });
    await enqueueEvent('budget', 'upsert', { id: 'global', amount: 100000 });
    const fetchMock = mockServer();

    await requestSync();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(getSyncSnapshot().status).toBe('signed-out');
    expect(await db.outbox.count()).toBe(1);
  });
});

describe('file d’envoi contre serveur simulé', () => {
  it('envoie avec la session (Authorization: Bearer), retire les événements acceptés et marque les refusés', async () => {
    const acceptedId = await enqueueEvent('budget', 'upsert', { id: 'global', amount: 100000 });
    const rejectedId = await enqueueEvent('budget', 'upsert', { id: 'cat:x', amount: 5 });
    const fetchMock = mockServer({
      onSync: (events) => {
        expect(events.map((e) => e.id)).toEqual([acceptedId, rejectedId]);
        return jsonResponse({
          accepted: [acceptedId],
          rejected: [{ id: rejectedId, reason: 'donnees_invalides' }],
          serverTime: new Date().toISOString(),
        });
      },
    });

    await requestSync();

    const eventCall = calls(fetchMock, '/v1/sync/events')[0];
    expect((eventCall[1] as RequestInit).headers).toMatchObject({ Authorization: `Bearer ${TOKEN}` });
    const remaining = await db.outbox.toArray();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).toBe(rejectedId);
    expect(remaining[0].status).toBe('failed');
    expect(getSyncSnapshot().status).toBe('idle');
    expect((await db.profile.get('me'))?.lastSyncAt).toBeDefined();
  });

  it('envoie aussitôt une saisie faite pendant la lecture du serveur', async () => {
    const accept = (events: { id: string }[]) => jsonResponse({ accepted: events.map((e) => e.id), rejected: [] });
    const fetchMock = mockServer({ onSync: accept });
    let late: Promise<string> | undefined;
    const server = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/v1/sync/pull')) late ??= enqueueEvent('budget', 'upsert', { id: 'global', amount: 1 });
      await late;
      return server(url, init);
    });

    await requestSync({ pull: true });

    await vi.waitFor(async () => expect(await db.outbox.count()).toBe(0));
    expect(calls(fetchMock, '/v1/sync/events')).toHaveLength(1);
  });

  it('garde les événements en attente quand le réseau tombe, et le dit exactement', async () => {
    const id = await enqueueEvent('budget', 'upsert', { id: 'global', amount: 100000 });
    mockServer({ health: 'down' });

    await requestSync();

    const kept = await db.outbox.where('id').equals(id).first();
    expect(kept?.status).toBe('pending');
    expect(getSyncSnapshot().status).toBe('offline');
  });

  it('retire la session et demande une reconnexion quand le serveur la refuse (401), sans effacer les données', async () => {
    await enqueueEvent('budget', 'upsert', { id: 'global', amount: 100000 });
    mockServer({ onSync: () => jsonResponse({ detail: 'session expirée' }, 401) });

    await requestSync();

    expect(getSyncSnapshot().status).toBe('expired');
    const profile = await db.profile.get('me');
    expect(profile?.sessionToken).toBeUndefined();
    expect(profile?.accountEmail).toBe('compte@example.test');
    expect(await db.outbox.count()).toBe(1);
  });
});

describe('lecture du serveur et réglages', () => {
  it('reçoit les opérations d’un autre appareil quand elles sont plus récentes', async () => {
    await db.transactions.put({
      id: 'tx-local', type: 'depense', amount: 100, motif: 'ancien', date: '2026-12-01', time: '10:00', space: 'personnel',
      createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', syncStatus: 'synced', receiptSent: false,
    });
    mockServer({
      pull: {
        transactions: [{ id: 'tx-serveur', type: 'entree', amount: 5000, motif: 'salaire', date: '2026-12-02', time: '09:00', space: 'personnel', createdAt: '2026-12-02T09:00:00.000Z', updatedAt: '2026-12-02T09:00:00.000Z' }],
        budgets: [], mashia: [], profile: null, serverTime: new Date().toISOString(),
      },
    });

    await requestSync({ pull: true });

    expect((await db.transactions.get('tx-serveur'))?.amount).toBe(5000);
    expect((await db.transactions.get('tx-serveur'))?.syncStatus).toBe('synced');
  });

  it('applique les réglages du serveur à un nouvel appareil, sans repasser par l’accueil', async () => {
    await db.profile.put({ id: 'me', paymentModes: [], onboardingDone: false, typicalAmounts: {}, createdAt: new Date().toISOString(), sessionToken: TOKEN });
    mockServer({
      pull: {
        transactions: [], budgets: [], mashia: [], serverTime: new Date().toISOString(),
        profile: {
          updatedAt: '2026-12-02T08:00:00.000Z',
          payload: { firstName: 'Awa', paymentModes: ['Espèces'], typicalAmounts: {}, alertPercent: 75, categories: [] },
        },
      },
    });

    await requestSync({ pull: true });

    const profile = await db.profile.get('me');
    expect(profile?.onboardingDone).toBe(true);
    expect(profile?.firstName).toBe('Awa');
    expect(profile?.alertPercent).toBe(75);
  });

  it('envoie les réglages modifiés ici, sans écraser le serveur par un profil vide', async () => {
    await db.profile.update('me', { firstName: 'Bintou', settingsHash: 'ancienne-empreinte' });
    const fetchMock = mockServer({
      profilePut: () => jsonResponse({ saved: true }),
    });

    await requestSync({ pull: true });

    const put = calls(fetchMock, '/v1/sync/profile');
    expect(put).toHaveLength(1);
    expect(JSON.parse(String((put[0][1] as RequestInit).body)).payload.firstName).toBe('Bintou');
  });
});
