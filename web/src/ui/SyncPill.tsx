import { useLiveQuery } from 'dexie-react-hooks';
import { useSyncExternalStore } from 'react';
import { db } from '../db';
import { getSyncSnapshot, subscribeSync } from '../lib/sync/engine';
import { syncLabel } from '../lib/syncLabel';
import { Icon } from './Icon';

// Indicateur discret : rien n'est jamais bloqué par le réseau.
export function SyncPill() {
  const pending = useLiveQuery(() => db.outbox.where('status').equals('pending').count(), [], 0);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);
  const sync = useSyncExternalStore(subscribeSync, getSyncSnapshot);

  const label = syncLabel(sync.status, pending, profile?.lastSyncAt);

  return (
    <p className="pill" role="status">
      <Icon name={label.busy ? 'list' : 'check'} size={14} />
      <span>{label.text}</span>
    </p>
  );
}
