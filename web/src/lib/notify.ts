// Notifications système pour les alertes de budget (cahier, section 8).
// Autorisées par l'utilisateur seulement. Sur iPhone, elles ne marchent que pour l'application installée (iOS 16.4 ou plus).
import { LocalNotifications } from '@capacitor/local-notifications';
import { hasNative, isNativeApp } from './native';

// Application Android : la WebView n'a pas l'API Notification. Le module natif la remplace ; son état est relu au démarrage
// et à chaque retour dans l'application, car l'autorisation peut changer dans les réglages du téléphone.
let nativePermission: NotificationPermission = 'default';

function fromNative(state: string): NotificationPermission {
  return state === 'granted' ? 'granted' : state === 'denied' ? 'denied' : 'default';
}

export async function refreshNativePermission(): Promise<void> {
  if (hasNative('LocalNotifications')) nativePermission = fromNative((await LocalNotifications.checkPermissions()).display);
}

// Identifiant numérique stable d'une alerte : la même alerte remplace la précédente. Au-dessus des rappels programmés.
function notificationId(tag: string): number {
  let hash = 0;
  for (const char of tag) hash = (hash * 31 + char.charCodeAt(0)) % 1_000_000_000;
  return 1_000_000 + hash;
}

export function notificationsSupported(): boolean {
  if (isNativeApp()) return hasNative('LocalNotifications');
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function notificationPermission(): NotificationPermission | 'unsupported' {
  if (!notificationsSupported()) return 'unsupported';
  return isNativeApp() ? nativePermission : Notification.permission;
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!notificationsSupported()) return 'unsupported';
  if (isNativeApp()) {
    // Déjà accordée : Android n'affiche rien et répond « granted ».
    nativePermission = fromNative((await LocalNotifications.requestPermissions()).display);
    return nativePermission;
  }
  return Notification.requestPermission();
}

// Affiche une notification : via le service worker si disponible (requis sur Android et iPhone), sinon directement.
// Ne lève jamais d'erreur : l'alerte reste de toute façon affichée sur l'accueil.
export async function notify(title: string, body: string, tag: string): Promise<void> {
  if (notificationPermission() !== 'granted') return;
  try {
    if (isNativeApp()) {
      await LocalNotifications.schedule({ notifications: [{ id: notificationId(tag), title, body, largeBody: body, isExactNotification: false }] });
      return;
    }
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) {
      await registration.showNotification(title, { body, tag });
      return;
    }
    new Notification(title, { body, tag });
  } catch {
    // Notification refusée ou non supportée dans ce contexte : rien à faire, l'accueil affiche l'alerte.
  }
}
