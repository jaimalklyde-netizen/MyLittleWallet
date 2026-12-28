// Reçus par email (cahier, section 13). Le reçu est mis en file d'envoi ; le serveur le rend et l'envoie.
// Un reçu par mouvement : une seconde demande ne crée pas de second envoi, sauf si le premier a échoué.

import { db } from '../db';
import { isValidEmail } from './email';
import { enqueueEvent } from './sync/outbox';
import { requestSync } from './sync/engine';

export type ReceiptRequest = 'queued' | 'already' | 'invalid' | 'missing';

export async function queueReceipt(transactionId: string, email: string): Promise<ReceiptRequest> {
  const address = email.trim();
  if (!isValidEmail(address)) return 'invalid';

  let outcome: ReceiptRequest = 'queued';
  await db.transaction('rw', [db.transactions, db.categories, db.profile, db.outbox], async () => {
    const tx = await db.transactions.get(transactionId);
    if (!tx || tx.deletedAt) {
      outcome = 'missing';
      return;
    }
    if (tx.receiptJobId && tx.receiptStatus !== 'failed') {
      outcome = 'already';
      return;
    }
    const jobId = `receipt-${crypto.randomUUID()}`;
    const category = (await db.categories.get(tx.categoryId ?? ''))?.name ?? 'Autre';
    await enqueueEvent('email', 'send', {
      jobId,
      kind: 'receipt',
      to: address,
      receipt: {
        transactionId: tx.id,
        date: tx.date,
        time: tx.time,
        label: tx.motif,
        category,
        paymentMode: tx.paymentMode ?? '',
        amount: tx.amount,
      },
    });
    await db.transactions.update(tx.id, { receiptJobId: jobId, receiptStatus: 'queued', receiptSent: false });
    const profile = await db.profile.get('me');
    if (!profile?.email) await db.profile.update('me', { email: address });
  });
  if (outcome === 'queued') void requestSync();
  return outcome;
}
