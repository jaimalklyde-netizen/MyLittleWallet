import { useState } from 'react';
import { documentErrorMessage, downloadPdf, EMAIL_FORMAT, emailDocument } from '../lib/documents';

// Export PDF d'une liste : téléchargement, ou envoi par email (adresse du compte par défaut, modifiable).
// Le PDF est construit au moment du clic, à partir des données affichées.
export function PdfExport({
  build,
  filename,
  subject,
  accountEmail,
  tour,
}: {
  build: () => Uint8Array<ArrayBuffer>;
  filename: string;
  subject: string;
  accountEmail?: string;
  /** Repère de la visite guidée, posé sur la rangée des boutons (cible assez petite pour que la carte la laisse visible). */
  tour?: string;
}) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(accountEmail ?? '');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  function download() {
    downloadPdf(build(), filename);
    setStatus('PDF téléchargé.');
  }

  async function send() {
    if (!EMAIL_FORMAT.test(to.trim())) {
      setStatus('Adresse email invalide.');
      return;
    }
    setBusy(true);
    setStatus('Envoi en cours…');
    try {
      await emailDocument({ to, subject, filename, message: '', bytes: build() });
      setStatus(`Envoyé à ${to.trim()}.`);
      setOpen(false);
    } catch (error) {
      setStatus(documentErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="export-title">
      <h2 id="export-title" className="section-title">
        Exporter en PDF
      </h2>
      <div className="actions" data-tour={tour}>
        <button type="button" className="btn-secondary" onClick={download}>
          Télécharger le PDF
        </button>
        <button type="button" className="btn-secondary" aria-expanded={open} aria-controls="export-email" onClick={() => setOpen((value) => !value)}>
          Envoyer par email
        </button>
      </div>
      {open && (
        <div id="export-email" className="form">
          <label className="field">
            <span>Adresse de réception</span>
            <input type="email" value={to} onChange={(e) => setTo(e.target.value)} maxLength={254} autoComplete="email" />
          </label>
          <div className="actions">
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void send()}>
              Envoyer le PDF
            </button>
          </div>
        </div>
      )}
      {status && (
        <p className="muted small" role="status">
          {status}
        </p>
      )}
    </section>
  );
}
