import { useLiveQuery } from 'dexie-react-hooks';
import { useSyncExternalStore } from 'react';
import { db } from '../db';
import { getSyncSnapshot, subscribeSync, type SyncStatus } from '../lib/sync/engine';
import { Icon } from './Icon';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function syncedAt(iso: string): string {
  const date = new Date(iso);
  return `${pad(date.getHours())} h ${pad(date.getMinutes())}`;
}

// Libellé unique, choisi dans cet ordre : réveil du service, éléments en attente, dernière synchro, ou simple enregistrement.
function describe(status: SyncStatus, pending: number, lastSyncAt: string | undefined): string {
  if (status === 'waking') return 'Service en réveil';
  if (status !== 'off' && pending > 0) {
    return pending === 1 ? '1 élément en attente de connexion' : `${pending} éléments en attente de connexion`;
  }
  if (status === 'idle' && lastSyncAt) return `Synchronisé à ${syncedAt(lastSyncAt)}`;
  return 'Enregistré sur cet appareil';
}

// Indicateur discret : rien n'est jamais bloqué par le réseau.
export function SyncPill() {
  const pending = useLiveQuery(() => db.outbox.where('status').equals('pending').count(), [], 0);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);
  const sync = useSyncExternalStore(subscribeSync, getSyncSnapshot);

  const label = describe(sync.status, pending, profile?.lastSyncAt);
  const waiting = sync.status === 'waking' || (sync.status !== 'off' && pending > 0);

  return (
    <p className="pill" role="status">
      <Icon name={waiting ? 'list' : 'check'} size={14} />
      <span>{label}</span>
    </p>
  );
}
