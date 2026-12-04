// Reprise unique des mouvements créés avant la file d'envoi (phase 4) : ils ont syncStatus « local » et aucun événement.
// Ils entrent dans la file une seule fois ; le drapeau profile.legacyOutboxDone empêche toute relance.

import { db } from '../../db';
import { enqueueEvent } from './outbox';

export async function enqueueLegacyTransactions(): Promise<number> {
  return db.transaction('rw', [db.transactions, db.profile, db.outbox], async () => {
    const profile = await db.profile.get('me');
    if (!profile || profile.legacyOutboxDone) return 0;
    const rows = await db.transactions.where('syncStatus').equals('local').toArray();
    for (const row of rows) {
      await db.transactions.update(row.id, { syncStatus: 'pending' });
      await enqueueEvent('transaction', 'create', { ...row, syncStatus: 'pending' });
    }
    await db.profile.update('me', { legacyOutboxDone: true });
    return rows.length;
  });
}
