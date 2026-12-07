// Notifications push (cahier, section 8) : l'appareil s'abonne au service de push, le serveur envoie l'alerte
// même application fermée. Sans clé VAPID au build, ou sans serveur, rien n'est fait : l'alerte reste sur l'accueil.
import { db } from '../db';
import { notificationsSupported, requestNotificationPermission } from './notify';
import { apiRequest, apiUrlConfigured } from './sync/api';
import { sessionToken } from './auth';

const VAPID_PUBLIC_KEY = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined) ?? '';

export type PushResult = 'ok' | 'unsupported' | 'denied' | 'unconfigured' | 'error';

export function pushSupported(): boolean {
  return notificationsSupported() && 'serviceWorker' in navigator && 'PushManager' in window;
}

export function pushConfigured(): boolean {
  return VAPID_PUBLIC_KEY.length > 0 && apiUrlConfigured();
}

// Clé publique VAPID (base64url) vers le format attendu par pushManager.subscribe.
function applicationKey(value: string): ArrayBuffer {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const raw = atob(padded);
  const buffer = new ArrayBuffer(raw.length);
  const view = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) view[i] = raw.charCodeAt(i);
  return buffer;
}

// Active les notifications push sur cet appareil : permission, abonnement, envoi au serveur.
export async function enablePush(): Promise<PushResult> {
  if (!pushSupported()) return 'unsupported';
  if (!pushConfigured()) return 'unconfigured';
  const permission = await requestNotificationPermission();
  if (permission !== 'granted') return 'denied';
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationKey(VAPID_PUBLIC_KEY) }));
    const json = subscription.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return 'error';
    const token = await sessionToken();
    if (!token) return 'error';
    await apiRequest('/v1/push/subscribe', {
      method: 'POST',
      token,
      body: { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } },
    });
    await db.profile.update('me', { pushEnabled: true });
    return 'ok';
  } catch {
    return 'error';
  }
}

// Le navigateur exige un geste de l'utilisateur pour afficher la demande d'autorisation :
// tant qu'elle n'a pas été posée, l'accueil propose un bouton (sauf si l'utilisateur a choisi « Plus tard »).
const PUSH_LATER_KEY = 'mlw-push-later';

export function pushPromptNeeded(): boolean {
  if (!pushSupported() || !pushConfigured()) return false;
  if (Notification.permission !== 'default') return false;
  try {
    return localStorage.getItem(PUSH_LATER_KEY) === null;
  } catch {
    return true;
  }
}

export function postponePushPrompt(): void {
  try {
    localStorage.setItem(PUSH_LATER_KEY, new Date().toISOString());
  } catch {
    // Stockage indisponible : la carte reviendra au prochain lancement.
  }
}

// Au démarrage : si l'autorisation est déjà accordée, l'abonnement est (ré)enregistré sans rien demander.
export async function refreshPush(): Promise<void> {
  if (!pushSupported() || !pushConfigured() || Notification.permission !== 'granted') return;
  await enablePush();
}

// Envoie une alerte au serveur, qui la transmet aux abonnements de l'appareil. Silencieux en cas d'échec.
export async function sendAlertPush(title: string, body: string, tag: string): Promise<void> {
  const profile = await db.profile.get('me');
  if (!profile?.pushEnabled || !profile.sessionToken || !pushConfigured()) return;
  try {
    await apiRequest('/v1/push/alert', { method: 'POST', token: profile.sessionToken, body: { title, body, tag } });
  } catch {
    // Hors ligne ou serveur endormi : l'alerte reste sur l'accueil et par email.
  }
}
