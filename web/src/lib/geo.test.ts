import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import { getPosition, GeoError, locateIfConsented, locateTransaction } from './geo';
import { createTransaction } from './transactions';

type Getter = (ok: PositionCallback, fail: PositionErrorCallback) => void;

// Remplace navigator.geolocation par un faux appareil. undefined = navigateur sans géolocalisation.
function stubGeolocation(getCurrentPosition: Getter | undefined): ReturnType<typeof vi.fn> | undefined {
  if (!getCurrentPosition) {
    vi.stubGlobal('navigator', {});
    return undefined;
  }
  const spy = vi.fn(getCurrentPosition);
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: spy } });
  return spy;
}

const fixedPosition: Getter = (ok) =>
  ok({ coords: { latitude: 9.641234567, longitude: -13.578123456, accuracy: 24.6 } } as GeolocationPosition);

beforeEach(async () => {
  await db.transactions.clear();
  await db.outbox.clear();
  await db.profile.clear();
  await db.profile.put({
    id: 'me',
    paymentModes: [],
    onboardingDone: true,
    typicalAmounts: {},
    createdAt: new Date().toISOString(),
    locationConsent: false,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getPosition', () => {
  it('renvoie les coordonnées arrondies et la précision en mètres', async () => {
    stubGeolocation(fixedPosition);
    expect(await getPosition()).toEqual({ lat: 9.641235, lon: -13.578123, accuracy: 25 });
  });

  it('dit exactement pourquoi la position manque : refus, délai, appareil, navigateur', async () => {
    stubGeolocation((_ok, fail) => fail({ code: 1 } as GeolocationPositionError));
    await expect(getPosition()).rejects.toMatchObject({ reason: 'denied' });

    stubGeolocation((_ok, fail) => fail({ code: 3 } as GeolocationPositionError));
    await expect(getPosition()).rejects.toMatchObject({ reason: 'timeout' });

    stubGeolocation((_ok, fail) => fail({ code: 2 } as GeolocationPositionError));
    await expect(getPosition()).rejects.toMatchObject({ reason: 'unavailable' });

    stubGeolocation(undefined);
    await expect(getPosition()).rejects.toBeInstanceOf(GeoError);
    await expect(getPosition()).rejects.toMatchObject({ reason: 'unsupported' });
  });
});

describe('locateTransaction', () => {
  it('enregistre la position de l’opération et la met en file d’envoi', async () => {
    stubGeolocation(fixedPosition);
    const id = await createTransaction({ type: 'depense', amount: 5000, motif: 'taxi', date: '2026-12-02' });

    expect(await locateTransaction(id)).toBe('saved');

    const row = await db.transactions.get(id);
    expect(row).toMatchObject({ lat: 9.641235, lon: -13.578123, geoAccuracy: 25 });
    const updates = await db.outbox.filter((event) => event.entity === 'transaction' && event.operation === 'update').toArray();
    expect(updates).toHaveLength(1);
    expect(updates[0].payload).toMatchObject({ id, lat: 9.641235 });
  });

  it('refusée : l’opération reste sans position, et la raison est renvoyée', async () => {
    stubGeolocation((_ok, fail) => fail({ code: 1 } as GeolocationPositionError));
    const id = await createTransaction({ type: 'depense', amount: 5000, motif: 'taxi', date: '2026-12-02' });

    expect(await locateTransaction(id)).toBe('denied');
    expect((await db.transactions.get(id))?.lat).toBeUndefined();
  });
});

describe('locateIfConsented', () => {
  it('ne demande jamais la position sans accord de l’utilisateur', async () => {
    const spy = stubGeolocation(fixedPosition);
    const id = await createTransaction({ type: 'depense', amount: 5000, motif: 'taxi', date: '2026-12-02' });

    await locateIfConsented(id);

    expect(spy).not.toHaveBeenCalled();
    expect((await db.transactions.get(id))?.lat).toBeUndefined();
  });

  it('localise automatiquement quand l’accord est donné', async () => {
    const spy = stubGeolocation(fixedPosition);
    await db.profile.update('me', { locationConsent: true });
    const id = await createTransaction({ type: 'depense', amount: 5000, motif: 'taxi', date: '2026-12-02' });

    await locateIfConsented(id);

    expect(spy).toHaveBeenCalledTimes(1);
    expect((await db.transactions.get(id))?.lat).toBe(9.641235);
  });

  it('crée l’opération avec sa position quand elle est déjà connue', async () => {
    const id = await createTransaction({
      type: 'depense',
      amount: 5000,
      motif: 'taxi',
      date: '2026-12-02',
      location: { lat: 9.5, lon: -13.5, accuracy: 10 },
    });
    expect(await db.transactions.get(id)).toMatchObject({ lat: 9.5, lon: -13.5, geoAccuracy: 10 });
  });
});
