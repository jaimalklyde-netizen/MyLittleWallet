// Notifications push (cahier, section 8) : l'appareil s'abonne au service de push, le serveur envoie l'alerte
// même application fermée. Sans clé VAPID au build, ou sans serveur, rien n'est fait : l'alerte reste sur l'accueil.
import { db } from '../db';
import { notificationPermission, notificationsSupported, requestNotificationPermission } from './notify';
import { isNativeApp } from './native';
import { refreshReminders } from './reminders';
import { apiRequest, apiUrlConfigured } from './sync/api';
import { sessionToken } from './auth';

const VAPID_PUBLIC_KEY = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined) ?? '';

export type PushResult = 'ok' | 'unsupported' | 'denied' | 'unconfigured' | 'error';

export function pushSupported(): boolean {
  if (isNativeApp()) return notificationsSupported();
  return notificationsSupported() && 'serviceWorker' in navigator && 'PushManager' in window;
}

export function pushConfigured(): boolean {
  if (isNativeApp()) return true; // notifications locales : ni clé ni serveur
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

// Écrit seulement si la valeur change : chaque écriture du profil relance les écrans qui le lisent.
async function setPushEnabled(value: boolean): Promise<void> {
  if (((await db.profile.get('me'))?.pushEnabled ?? false) !== value) await db.profile.update('me', { pushEnabled: value });
}

// Active les notifications push sur cet appareil : permission, abonnement, envoi au serveur.
export async function enablePush(): Promise<PushResult> {
  if (!pushSupported()) return 'unsupported';
  if (!pushConfigured()) return 'unconfigured';
  const permission = await requestNotificationPermission();
  if (permission !== 'granted') return 'denied';
  if (isNativeApp()) {
    await setPushEnabled(true);
    await refreshReminders();
    return 'ok';
  }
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
// tant qu'elle n'est pas accordée, une fenêtre avec un seul bouton « OK » s'affiche à chaque entrée dans l'application.
export function pushGateNeeded(): boolean {
  if (!pushSupported() || !pushConfigured()) return false;
  // Android : une seule demande à l'entrée. Ensuite, l'activation se fait depuis l'accueil ou les réglages.
  if (isNativeApp()) return notificationPermission() === 'default' && localStorage.getItem(NATIVE_ASKED_KEY) === null;
  return Notification.permission !== 'granted';
}

const NATIVE_ASKED_KEY = 'mlw-native-notifications-asked';

export function markPushGateSeen(): void {
  if (isNativeApp()) localStorage.setItem(NATIVE_ASKED_KEY, '1');
}

// Au démarrage : si l'autorisation est déjà accordée, l'abonnement est (ré)enregistré sans rien demander.
export async function refreshPush(): Promise<void> {
  if (!pushSupported() || !pushConfigured()) return;
  if (notificationPermission() !== 'granted') {
    // Autorisation retirée dans les réglages du téléphone : l'accueil repropose l'activation, sans fenêtre système.
    if (isNativeApp()) await setPushEnabled(false);
    return;
  }
  await enablePush();
}

// Envoie une alerte au serveur, qui la transmet aux abonnements de l'appareil. Silencieux en cas d'échec.
export async function sendAlertPush(title: string, body: string, tag: string): Promise<void> {
  if (isNativeApp()) return; // déjà affichée par le téléphone (lib/notify.ts)
  const profile = await db.profile.get('me');
  if (!profile?.pushEnabled || !profile.sessionToken || !pushConfigured()) return;
  try {
    await apiRequest('/v1/push/alert', { method: 'POST', token: profile.sessionToken, body: { title, body, tag } });
  } catch {
    // Hors ligne ou serveur endormi : l'alerte reste sur l'accueil et par email.
  }
}
