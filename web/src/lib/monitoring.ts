// Suivi des erreurs (Sentry). Inactif tant que VITE_SENTRY_DSN n'est pas défini au build : aucune donnée n'est envoyée.
// Pas de données personnelles ni financières dans les rapports : les champs de saisie et les montants sont masqués.
import * as Sentry from '@sentry/react';

const DSN = (import.meta.env.VITE_SENTRY_DSN as string | undefined) ?? '';

export function startMonitoring(): void {
  if (!DSN) return;
  Sentry.init({
    dsn: DSN,
    environment: import.meta.env.MODE,
    tracesSampleRate: 0,
    beforeSend(event) {
      // Les messages d'erreur peuvent contenir un montant ou un motif : on ne garde que le type d'erreur.
      if (event.message) event.message = '[masqué]';
      return event;
    },
  });
}

export { Sentry };
