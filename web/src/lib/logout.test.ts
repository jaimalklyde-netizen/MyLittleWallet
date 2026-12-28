import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { canSignBackIn } from './auth';
import { configureApiForTests } from './sync/api';

beforeAll(() => configureApiForTests('https://api.test'));
afterEach(() => vi.unstubAllGlobals());

it.each([
  [200, true],
  [401, true], // session expirée, mais le serveur répond : la reconnexion est possible
  [503, false], // base coupée
])('reconnexion possible quand le serveur répond %i : %s', async (status, expected) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status })));
  expect(await canSignBackIn()).toBe(expected);
});

it('reconnexion impossible hors ligne', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
  expect(await canSignBackIn()).toBe(false);
});
