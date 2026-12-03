import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  adminErrorMessage,
  type AdminMetrics,
  type AdminSession,
  clearAdminSession,
  endAdminSession,
  isUnauthorized,
  loadAdminMetrics,
  percent,
  quotaLevel,
  readAdminSession,
  sendAdminCode,
  verifyAdminCode,
  yesNo,
} from '../lib/admin';
import { EMAIL_PATTERN, normalizeEmail } from '../lib/auth';

// Statuts des emails tels que le serveur les renvoie (api/app/email_jobs.py), en français.
const EMAIL_STATUS_LABEL: Record<string, string> = {
  sent: 'Envoyés',
  failed: 'Échecs',
  queued: 'En file d’attente',
  held: 'En attente',
  disabled: 'Désactivés',
};

// Tableau de bord administrateur, à l'adresse /dev/admin. Connexion par code reçu par email (adresse administrateur seulement).
// Affiche des compteurs : jamais de montant, de motif, de date précise ni d'adresse.
export function AdminDashboard() {
  const [session, setSession] = useState<AdminSession | null>(readAdminSession);
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [metrics, setMetrics] = useState<AdminMetrics | null>(null);
  const [loadError, setLoadError] = useState('');

  const refresh = useCallback(async (current: AdminSession) => {
    setBusy(true);
    setLoadError('');
    try {
      setMetrics(await loadAdminMetrics(current.token));
    } catch (error) {
      if (isUnauthorized(error)) {
        clearAdminSession();
        setSession(null);
        setMetrics(null);
        setMessage('Session expirée. Reconnectez-vous.');
      } else {
        setLoadError(adminErrorMessage(error));
      }
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (session) void refresh(session);
  }, [session, refresh]);

  async function requestCode(event: FormEvent) {
    event.preventDefault();
    const address = normalizeEmail(email);
    if (!EMAIL_PATTERN.test(address)) {
      setMessage('Adresse email invalide.');
      return;
    }
    setBusy(true);
    try {
      const sent = await sendAdminCode(address);
      setStep('code');
      // Réponse identique pour toute autre adresse : rien ne révèle qui est administrateur.
      setMessage(sent.devCode ? `Code de développement : ${sent.devCode}` : 'Si cette adresse est autorisée, un code vient d’être envoyé.');
    } catch (error) {
      setMessage(adminErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function checkCode(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const opened = await verifyAdminCode(email, code);
      setSession(opened);
      setMessage('');
      setCode('');
    } catch (error) {
      setMessage(adminErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (!session) return;
    setBusy(true);
    await endAdminSession(session.token);
    setSession(null);
    setMetrics(null);
    setStep('email');
    setMessage('Vous êtes déconnecté.');
    setBusy(false);
  }

  if (!session) {
    return (
      <main className="admin-page">
        <section className="card admin-login" aria-labelledby="admin-login-title">
          <h1 id="admin-login-title" className="title">
            Tableau de bord
          </h1>
          <p className="muted small">Accès réservé à l’administrateur. Un code à usage unique est envoyé par email.</p>
          {step === 'email' ? (
            <form onSubmit={(event) => void requestCode(event)}>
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
            <form onSubmit={(event) => void checkCode(event)}>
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

  const quota = metrics?.emails;
  const level = quota ? quotaLevel(quota.envoyesAujourdhui, quota.quotaJournalier, quota.seuilAlerte) : 'ok';

  return (
    <main className="admin-page">
      <header className="admin-top">
        <div>
          <h1 className="title">Tableau de bord</h1>
          <p className="muted small">
            {session.email}
            {metrics ? ` · version ${metrics.version} · serveur ${formatTime(metrics.serverTime)}` : ''}
          </p>
        </div>
        <div className="admin-top-actions">
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => void refresh(session)}>
            {busy ? 'Chargement…' : 'Actualiser'}
          </button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => void signOut()}>
            Se déconnecter
          </button>
        </div>
      </header>

      {loadError && (
        <p className="notice" role="alert">
          {loadError}
        </p>
      )}
      {message && (
        <p className="muted small" role="status">
          {message}
        </p>
      )}

      {metrics && (
        <>
          <section className="admin-kpis" aria-label="Indicateurs">
            <Kpi label="Comptes" value={metrics.comptes.total} hint={`${metrics.comptes.sessionsActives} sessions actives`} />
            <Kpi label="Codes aujourd’hui" value={metrics.comptes.codesAujourdhui} />
            <Kpi label="Opérations synchronisées" value={metrics.donnees.transactions} hint={`${metrics.donnees.mashia} lignes Mashia`} />
            <Kpi label="Budgets" value={metrics.donnees.budgets} />
            <Kpi label="Événements de synchronisation" value={metrics.donnees.evenements} />
            <Kpi label="Abonnements push" value={metrics.push.abonnements} hint={metrics.push.actif ? 'Notifications actives' : 'Notifications désactivées'} />
          </section>

          <section className="admin-grid">
            <article className="card" aria-labelledby="admin-mail-title">
              <h2 id="admin-mail-title" className="section-title">
                Emails
              </h2>
              <p className="muted small">
                {metrics.emails.actif ? 'Envoi actif' : 'Envoi désactivé'} · {metrics.emails.envoyesAujourdhui} envoyés aujourd’hui sur{' '}
                {metrics.emails.quotaJournalier}
              </p>
              <div
                className={`progress${level === 'plein' ? ' over' : ''}`}
                role="progressbar"
                aria-label="Quota journalier d’emails"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent(metrics.emails.envoyesAujourdhui, metrics.emails.quotaJournalier)}
              >
                <span style={{ width: `${percent(metrics.emails.envoyesAujourdhui, metrics.emails.quotaJournalier)}%` }} />
              </div>
              {level !== 'ok' && (
                <p className={level === 'plein' ? 'notice notice-over' : 'notice'} role="status">
                  {level === 'plein' ? 'Quota journalier atteint.' : `Seuil d’alerte atteint (${metrics.emails.seuilAlerte} emails).`}
                </p>
              )}
              <Table
                caption="Statuts des emails"
                head={['Statut', 'Nombre']}
                rows={Object.entries(metrics.emails.statuts).map(([status, count]) => [EMAIL_STATUS_LABEL[status] ?? status, String(count)])}
                empty="Aucun email enregistré."
              />
            </article>

            <article className="card" aria-labelledby="admin-ai-title">
              <h2 id="admin-ai-title" className="section-title">
                Assistant IA
              </h2>
              <Table
                caption="Modèles et état"
                head={['Modèle', 'Fournisseur', 'Disponible', 'Pause', 'Quota', 'Dernier statut']}
                rows={Object.entries(metrics.ia).map(([id, status]) => [
                  id,
                  status.provider,
                  yesNo(status.available),
                  yesNo(status.breakerOpen),
                  yesNo(status.quotaCooldown),
                  status.lastStatus ?? '—',
                ])}
                empty="Aucun modèle configuré : l’assistant fonctionne en local."
              />
            </article>
          </section>

          <p className="muted small">
            Aucun montant, motif, date précise ni adresse n’est affiché : le serveur ne renvoie que des compteurs. Démarré le{' '}
            {formatTime(metrics.startedAt)}.
          </p>
        </>
      )}
    </main>
  );
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
}

function Kpi({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="admin-kpi">
      <p className="muted small">{label}</p>
      <p className="admin-kpi-value num">{value.toLocaleString('fr-FR')}</p>
      {hint && <p className="muted small">{hint}</p>}
    </div>
  );
}

function Table({ caption, head, rows, empty }: { caption: string; head: string[]; rows: ReactNode[][]; empty: string }) {
  if (rows.length === 0) return <p className="muted small">{empty}</p>;
  return (
    <div className="admin-table-wrap" role="region" aria-label={caption} tabIndex={0}>
      <table className="admin-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {head.map((title) => (
              <th key={title} scope="col">
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, rowIndex) => (
            <tr key={rowIndex}>
              {cells.map((cell, cellIndex) => (
                <td key={cellIndex}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
