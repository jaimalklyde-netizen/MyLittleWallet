import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../db';
import { ensureDeviceToken, generateDeviceToken } from './device';

beforeEach(async () => {
  await db.profile.clear();
  await db.profile.put({
    id: 'me',
    paymentModes: [],
    onboardingDone: true,
    typicalAmounts: {},
    createdAt: new Date().toISOString(),
  });
});

describe('jeton d’appareil', () => {
  it('fait 256 bits en base64url, sans remplissage (43 caractères)', () => {
    expect(generateDeviceToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('ne produit pas deux fois le même jeton', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generateDeviceToken()));
    expect(tokens.size).toBe(50);
  });

  it('garde le même jeton une fois créé', async () => {
    const first = await ensureDeviceToken();
    expect(await ensureDeviceToken()).toBe(first);
    expect((await db.profile.get('me'))?.deviceToken).toBe(first);
  });
});
