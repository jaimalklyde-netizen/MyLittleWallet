import { useState } from 'react';
import { documentErrorMessage, downloadPdf, EMAIL_FORMAT, emailDocument } from '../lib/documents';
import { Sheet } from './Sheet';

// Export PDF d'une liste : un seul bouton « Exporter en PDF ». Il ouvre une fenêtre centrée avec deux choix :
// télécharger le PDF, ou l'envoyer par email (adresse du compte par défaut, modifiable).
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
  /** Repère de la visite guidée, posé sur le bouton (cible assez grande pour que la carte la laisse visible). */
  tour?: string;
}) {
  const [open, setOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [to, setTo] = useState(accountEmail ?? '');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  function openChoices() {
    setStatus('');
    setEmailOpen(false);
    setOpen(true);
  }

  function download() {
    downloadPdf(build(), filename);
    setOpen(false);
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
    <>
      <section className="card export-card" aria-label="Exporter en PDF" data-tour={tour}>
        <button type="button" className="export-button" aria-haspopup="dialog" onClick={openChoices}>
          <span>Exporter en PDF</span>
          <span aria-hidden="true">›</span>
        </button>
      </section>
      {status && (
        <p className="muted small" role="status">
          {status}
        </p>
      )}

      <Sheet open={open} title="Exporter en PDF" placement="center" onClose={() => setOpen(false)}>
        <div className="export-choices">
          <button type="button" className="export-choice" onClick={download}>
            Télécharger le PDF
          </button>
          <button type="button" className="export-choice" aria-expanded={emailOpen} aria-controls="export-email" onClick={() => setEmailOpen((value) => !value)}>
            Envoyer par email
          </button>
          {emailOpen && (
            <div id="export-email" className="form">
              <label className="field">
                <span>Adresse de réception</span>
                <input type="email" value={to} onChange={(e) => setTo(e.target.value)} maxLength={254} autoComplete="email" />
              </label>
              <button type="button" className="btn-primary" disabled={busy} onClick={() => void send()}>
                Envoyer le PDF
              </button>
            </div>
          )}
          {busy && (
            <p className="muted small" role="status">
              Envoi en cours…
            </p>
          )}
        </div>
      </Sheet>
    </>
  );
}
