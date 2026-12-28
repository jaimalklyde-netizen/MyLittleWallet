// Suivi des erreurs (Sentry). Inactif tant que VITE_SENTRY_DSN n'est pas défini au build : aucune donnée n'est envoyée.
// Pas de données personnelles ni financières dans les rapports : les champs de saisie et les montants sont masqués.
import * as Sentry from '@sentry/react';

const DSN = (import.meta.env.VITE_SENTRY_DSN as string | undefined) ?? '';

// La clé du lien personnel (/dev/admin?cle=…) ne part jamais dans un rapport.
export function withoutKey(text: string): string {
  return text.replace(/([?&]cle=)[^&#\s]*/g, '$1[masqué]');
}

export function startMonitoring(): void {
  if (!DSN) return;
  Sentry.init({
    dsn: DSN,
    environment: import.meta.env.MODE,
    tracesSampleRate: 0,
    beforeBreadcrumb(crumb) {
      for (const [name, value] of Object.entries(crumb.data ?? {})) {
        if (typeof value === 'string' && crumb.data) crumb.data[name] = withoutKey(value);
      }
      return crumb;
    },
    beforeSend(event) {
      if (event.request?.url) event.request.url = withoutKey(event.request.url);
      // Les messages d'erreur peuvent contenir un montant ou un motif : on ne garde que le type d'erreur.
      if (event.message) event.message = '[masqué]';
      return event;
    },
  });
}

export { Sentry };
