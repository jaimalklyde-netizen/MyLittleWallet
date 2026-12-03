import { useState, type FormEvent } from 'react';
import { AuthFailure, requestLoginCode, verifyLoginCode, type CodeRequest } from '../lib/auth';

const MESSAGES: Record<AuthFailure['reason'], string> = {
  pending: 'Des données de l’autre compte ne sont pas encore envoyées. Reconnectez-vous avec ce compte pour les envoyer.',
  invalid_email: 'Adresse email incorrecte.',
  bad_code: 'Code incorrect ou expiré. Vérifiez le dernier code reçu, ou demandez-en un nouveau.',
  too_many: 'Trop de demandes. Patientez un quart d’heure avant de réessayer.',
  send_failed: 'Envoi du code impossible pour le moment. Réessayez dans un instant.',
  not_configured: 'La connexion n’est pas disponible sur cette version de l’application.',
  offline: 'Pas de connexion internet. Réessayez quand le réseau revient.',
};

function messageFor(error: unknown): string {
  return error instanceof AuthFailure ? MESSAGES[error.reason] : MESSAGES.offline;
}

interface AuthFormProps {
  /** login : compte ordinaire. admin : tableau de bord, réservé à l'administrateur. */
  purpose?: 'login' | 'admin';
  onDone: (email: string) => void;
  submitLabel?: string;
}

// Deux temps : adresse email, puis code à 6 chiffres reçu par mail. Le code n'est jamais affiché hors développement.
export function AuthForm({ purpose = 'login', onDone, submitLabel = 'Continuer' }: AuthFormProps) {
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [devCode, setDevCode] = useState<string | undefined>();

  async function sendCode(event?: FormEvent) {
    event?.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result: CodeRequest = await requestLoginCode(email, purpose);
      setDevCode(result.devCode);
      setStep('code');
      setNotice(`Code envoyé à ${email.trim().toLowerCase()}. Il est valable 10 minutes.`);
    } catch (failure) {
      setError(messageFor(failure));
    } finally {
      setBusy(false);
    }
  }

  async function verify(event?: FormEvent) {
    event?.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(code.trim())) {
      setError('Saisissez les 6 chiffres reçus par email.');
      return;
    }
    setBusy(true);
    try {
      const user = await verifyLoginCode(email, code, purpose);
      onDone(user.email);
    } catch (failure) {
      setError(messageFor(failure));
    } finally {
      setBusy(false);
    }
  }

  if (step === 'email') {
    return (
      <form className="auth-form" onSubmit={(event) => void sendCode(event)} noValidate>
        <label className="field">
          <span>Adresse email</span>
          <input
            type="email"
            inputMode="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="vous@exemple.com"
            maxLength={254}
            aria-invalid={error !== null}
            aria-describedby={error ? 'auth-error' : undefined}
          />
        </label>
        {error && (
          <p className="error" id="auth-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn-primary" disabled={busy || email.trim() === ''}>
          {busy ? 'Envoi…' : 'Recevoir le code'}
        </button>
      </form>
    );
  }

  return (
    <form className="auth-form" onSubmit={(event) => void verify(event)} noValidate>
      <p className="muted" role="status">
        {notice}
      </p>
      {devCode && <p className="muted small">Code de test (développement) : {devCode}</p>}
      <label className="field">
        <span>Code à 6 chiffres</span>
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
          aria-invalid={error !== null}
          aria-describedby={error ? 'auth-error' : undefined}
        />
      </label>
      {error && (
        <p className="error" id="auth-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn-primary" disabled={busy || code.length !== 6}>
        {busy ? 'Vérification…' : submitLabel}
      </button>
      <div className="auth-actions">
        <button type="button" className="link-button" disabled={busy} onClick={() => void sendCode()}>
          Renvoyer le code
        </button>
        <button type="button" className="link-button" disabled={busy} onClick={() => setStep('email')}>
          Changer d’adresse
        </button>
      </div>
    </form>
  );
}
