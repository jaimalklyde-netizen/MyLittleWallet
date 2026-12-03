// Jeton d'appareil : 256 bits aléatoires, base64url sans remplissage (43 caractères). Gardé dans le profil local.

import { db } from '../../db';

export function generateDeviceToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function ensureDeviceToken(): Promise<string> {
  const profile = await db.profile.get('me');
  if (profile?.deviceToken) return profile.deviceToken;
  const token = generateDeviceToken();
  await db.profile.update('me', { deviceToken: token });
  return token;
}
