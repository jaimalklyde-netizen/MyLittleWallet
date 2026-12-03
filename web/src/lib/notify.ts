// Notifications système pour les alertes de budget (cahier, section 8).
// Autorisées par l'utilisateur seulement. Sur iPhone, elles ne marchent que pour l'application installée (iOS 16.4 ou plus).

export function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function notificationPermission(): NotificationPermission | 'unsupported' {
  return notificationsSupported() ? Notification.permission : 'unsupported';
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!notificationsSupported()) return 'unsupported';
  return Notification.requestPermission();
}

// Affiche une notification : via le service worker si disponible (requis sur Android et iPhone), sinon directement.
// Ne lève jamais d'erreur : l'alerte reste de toute façon affichée sur l'accueil.
export async function notify(title: string, body: string, tag: string): Promise<void> {
  if (!notificationsSupported() || Notification.permission !== 'granted') return;
  try {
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
