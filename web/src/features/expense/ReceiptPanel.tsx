import { useLiveQuery } from 'dexie-react-hooks';
import { useState, useSyncExternalStore } from 'react';
import { db } from '../../db';
import { queueReceipt } from '../../lib/receipts';
import { getSyncSnapshot, subscribeSync } from '../../lib/sync/engine';
import { useToast } from '../../ui/Toast';

function sentOn(iso: string): string {
  return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

// Reçu d'un mouvement enregistré : demande d'envoi, puis état (en attente, envoyé, échec, non configuré).
export function ReceiptPanel({ transactionId }: { transactionId: string }) {
  const toast = useToast();
  const transaction = useLiveQuery(() => db.transactions.get(transactionId), [transactionId], undefined);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);
  const sync = useSyncExternalStore(subscribeSync, getSyncSnapshot);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!transaction) return null;

  const address = draft ?? profile?.email ?? '';

  const failed = transaction.receiptStatus === 'failed';
  if (transaction.receiptJobId && !failed) {
    let status = 'En attente d’envoi';
    if (transaction.receiptStatus === 'sent') {
      status = transaction.receiptSentAt ? `Envoyé le ${sentOn(transaction.receiptSentAt)}` : 'Envoyé';
    } else if (transaction.receiptStatus === 'disabled') {
      status = 'Envoi par email non configuré sur le serveur';
    }
    return (
      <section className="receipt" aria-label="Reçu par email">
        <p className="receipt-status">Reçu : {status}</p>
      </section>
    );
  }

  // Serveur connu et envoi d'email désactivé : état discret, pas de formulaire.
  if (sync.features && !sync.features.email) {
    return (
      <section className="receipt" aria-label="Reçu par email">
        <p className="receipt-status muted">Reçu par email : non configuré sur le serveur.</p>
      </section>
    );
  }

  async function send() {
    setBusy(true);
    setError('');
    try {
      const outcome = await queueReceipt(transactionId, address);
      if (outcome === 'invalid') setError('Adresse email invalide.');
      else if (outcome === 'missing') setError('Mouvement introuvable.');
      else if (outcome === 'queued') toast.show({ message: 'Reçu mis en file d’envoi' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="receipt" aria-label="Reçu par email">
      {failed && <p className="receipt-status">Reçu : échec de l’envoi après plusieurs tentatives. Tu peux le renvoyer.</p>}
      <label className="field">
        <span>Envoyer un reçu à</span>
        <input
          type="email"
          value={address}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={254}
          autoComplete="email"
          placeholder="adresse@exemple.com"
        />
      </label>
      {error && (
        <p className="receipt-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="btn-secondary" disabled={busy || !address.trim()} onClick={() => void send()}>
        Envoyer le reçu
      </button>
    </section>
  );
}
