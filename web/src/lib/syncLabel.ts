// Libellé de la pastille de synchronisation. Ne dit « en attente de connexion » que si c'est vrai.
import type { SyncStatus } from './sync/engine';

export interface SyncLabel {
  text: string;
  /** Vrai pendant un envoi ou une connexion en cours (icône d'attente). */
  busy: boolean;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function syncedAt(iso: string): string {
  const date = new Date(iso);
  return `${pad(date.getHours())} h ${pad(date.getMinutes())}`;
}

export function syncLabel(status: SyncStatus, pending: number, lastSyncAt?: string): SyncLabel {
  switch (status) {
    case 'waking':
      return { text: 'Connexion au serveur…', busy: true };
    case 'syncing':
      return { text: 'Envoi en cours…', busy: true };
    case 'expired':
      return { text: 'Reconnexion nécessaire pour synchroniser', busy: false };
    case 'signed-out':
      return { text: 'Connectez-vous pour envoyer vos données', busy: false };
    case 'unconfigured':
    case 'off':
      return { text: 'Enregistré sur cet appareil', busy: false };
    case 'offline':
      if (pending > 0) {
        return { text: pending === 1 ? '1 élément en attente de connexion' : `${pending} éléments en attente de connexion`, busy: false };
      }
      return { text: 'Hors connexion : enregistré sur cet appareil', busy: false };
    case 'idle':
      if (pending > 0) return { text: 'Envoi en cours…', busy: true };
      return lastSyncAt
        ? { text: `Synchronisé à ${syncedAt(lastSyncAt)}`, busy: false }
        : { text: 'Enregistré sur cet appareil', busy: false };
    default:
      return { text: 'Enregistré sur cet appareil', busy: false };
  }
}
