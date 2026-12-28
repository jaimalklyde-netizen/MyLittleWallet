// Secours quand l'appareil n'a ni lien personnel ni session du propriétaire : code à usage unique reçu par email.
import { useState, type FormEvent } from 'react';
import { adminErrorMessage, sendAdminCode, verifyAdminCode, type AdminAccess } from '../../lib/admin';
import { EMAIL_PATTERN, normalizeEmail } from '../../lib/auth';

export function AdminLogin({ notice, onOpen }: { notice: string; onOpen: (access: AdminAccess) => void }) {
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState(notice);
  const [busy, setBusy] = useState(false);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      setMessage(adminErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function requestCode(event: FormEvent) {
    event.preventDefault();
    const address = normalizeEmail(email);
    if (!EMAIL_PATTERN.test(address)) {
      setMessage('Adresse email invalide.');
      return;
    }
    void run(async () => {
      const sent = await sendAdminCode(address);
      setStep('code');
      // Réponse identique pour toute autre adresse : rien ne révèle qui est administrateur.
      setMessage(sent.devCode ? `Code de développement : ${sent.devCode}` : 'Si cette adresse est autorisée, un code vient d’être envoyé.');
    });
  }

  function checkCode(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const session = await verifyAdminCode(email, code);
      onOpen({ kind: 'code', token: session.token });
    });
  }

  return (
    <main className="admin-page">
      <section className="card admin-login" aria-labelledby="admin-login-title">
        <h1 id="admin-login-title" className="title">
          Tableau de bord
        </h1>
        <p className="muted small">Ouvre ton lien personnel une fois sur ce téléphone : il suffit ensuite. Sans le lien, un code est envoyé par email.</p>
        {step === 'email' ? (
          <form onSubmit={requestCode}>
            <label className="field">
              <span>Adresse de connexion</span>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" maxLength={254} required />
            </label>
            <div className="actions">
              <button type="submit" className="btn-primary" disabled={busy}>
                Recevoir le code
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={checkCode}>
            <label className="field">
              <span>Code à 6 chiffres</span>
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                required
              />
            </label>
            <div className="actions">
              <button type="submit" className="btn-primary" disabled={busy || code.length !== 6}>
                Ouvrir le tableau de bord
              </button>
              <button type="button" className="link-button" onClick={() => setStep('email')}>
                Changer d’adresse
              </button>
            </div>
          </form>
        )}
        {message && (
          <p className="muted small" role="status">
            {message}
          </p>
        )}
      </section>
    </main>
  );
}
