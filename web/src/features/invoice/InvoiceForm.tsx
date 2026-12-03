import { useState } from 'react';
import type { Transaction } from '../../db';
import { formatGNF } from '../../format';
import { invoiceDocument, invoiceNumber } from '../../lib/exports';
import { documentErrorMessage, downloadPdf, EMAIL_FORMAT, emailDocument } from '../../lib/documents';
import { buildPdf } from '../../lib/pdf';
import { useToast } from '../../ui/Toast';

// Facture d'un mouvement : intitulé, client facultatif, PDF à télécharger ou à envoyer par email.
// Le destinataire est affiché avant l'envoi : l'adresse du client, sinon celle du compte.
export function InvoiceForm({
  transaction,
  categoryName,
  issuer,
  accountEmail,
  onDone,
}: {
  transaction: Transaction;
  categoryName: string;
  issuer?: string;
  accountEmail?: string;
  onDone: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(transaction.motif || categoryName);
  const [client, setClient] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  const number = invoiceNumber(transaction.date, transaction.id);
  const filename = `${number}.pdf`;
  const recipient = clientEmail.trim() || accountEmail?.trim() || '';

  function build() {
    return buildPdf(
      invoiceDocument({
        number,
        name,
        client,
        issuer,
        date: transaction.date,
        amount: transaction.amount,
        paymentMode: transaction.paymentMode,
      }),
    );
  }

  function download() {
    downloadPdf(build(), filename);
    setStatus('Facture téléchargée.');
  }

  async function send() {
    if (!EMAIL_FORMAT.test(recipient)) {
      setStatus('Adresse email invalide.');
      return;
    }
    setBusy(true);
    setStatus('Envoi en cours…');
    try {
      await emailDocument({
        to: recipient,
        subject: `Facture ${number}`,
        filename,
        message: client.trim() ? `Facture pour ${client.trim()}.` : '',
        bytes: build(),
      });
      toast.show({ message: 'Facture envoyée' });
      onDone();
    } catch (error) {
      setStatus(documentErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form">
      <p className="num">
        {number} · {formatGNF(transaction.amount)}
      </p>
      <label className="field">
        <span>Intitulé de la facture</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      </label>
      <label className="field">
        <span>Client (facultatif)</span>
        <input value={client} onChange={(e) => setClient(e.target.value)} maxLength={80} autoComplete="off" />
      </label>
      <label className="field">
        <span>Email du client (facultatif)</span>
        <input type="email" value={clientEmail} onChange={(e) => setClientEmail(e.target.value)} maxLength={254} autoComplete="off" />
      </label>
      <p className="muted small">Destinataire de l’envoi : {recipient || 'aucune adresse'}</p>
      {status && (
        <p className="muted small" role="status">
          {status}
        </p>
      )}
      <div className="actions">
        <button type="button" className="btn-primary" disabled={busy || !name.trim() || !recipient} onClick={() => void send()}>
          Envoyer la facture par email
        </button>
        <button type="button" className="btn-secondary" disabled={!name.trim()} onClick={download}>
          Télécharger la facture (PDF)
        </button>
      </div>
    </div>
  );
}
