// Tableau de bord du propriétaire, à l'adresse /dev/admin, pensé pour le téléphone. Lecture seule.
// Avec le lien personnel (ou la session du propriétaire dans l'application), il s'ouvre sans rien demander.
import { useCallback, useEffect, useState } from 'react';
import {
  adminErrorMessage,
  clearAdminSession,
  endAdminSession,
  findAdminAccess,
  forgetAdminKey,
  isDatabaseDown,
  isUnauthorized,
  loadAdminData,
  loadAdminEmails,
  loadAdminMetrics,
  type AdminAccess,
  type AdminData,
  type AdminEmails,
  type AdminMetrics,
} from '../lib/admin';
import { formatMoment } from '../lib/adminData';
import { requestSync } from '../lib/sync/engine';
import { AccountView } from '../features/admin/AccountView';
import { ActivityView } from '../features/admin/ActivityView';
import { AdminLogin } from '../features/admin/AdminLogin';
import { MailView } from '../features/admin/MailView';

type Tab = 'comptes' | 'mails' | 'activite';
const TABS: { id: Tab; label: string }[] = [
  { id: 'comptes', label: 'Comptes' },
  { id: 'mails', label: 'Mails' },
  { id: 'activite', label: 'Activité' },
];
// Les données de cet appareil partent d'abord ; au-delà, on lit ce que le serveur a déjà.
const LOCAL_SYNC_LIMIT_MS = 8_000;

export function AdminDashboard() {
  const [access, setAccess] = useState<AdminAccess | null | undefined>(undefined);
  const [notice, setNotice] = useState('');
  const [tab, setTab] = useState<Tab>('comptes');
  const [accountId, setAccountId] = useState('');
  const [data, setData] = useState<AdminData | null>(null);
  const [emails, setEmails] = useState<AdminEmails | null>(null);
  const [metrics, setMetrics] = useState<AdminMetrics | null>(null);
  const [problem, setProblem] = useState('');
  const [mailProblem, setMailProblem] = useState('');
  const [metricsProblem, setMetricsProblem] = useState('');
  const [busy, setBusy] = useState(false);

  const close = useCallback((message: string, next: AdminAccess | null = null) => {
    clearAdminSession();
    setData(null);
    setEmails(null);
    setMetrics(null);
    setNotice(message);
    setAccess(next);
  }, []);

  const refresh = useCallback(
    async (current: AdminAccess) => {
      setBusy(true);
      // Les mails ne dépendent pas de la base : ils s'affichent dès qu'ils arrivent.
      const readMails = () =>
        loadAdminEmails(current).then(
          (loaded) => {
            setEmails(loaded);
            setMailProblem('');
          },
          (error: unknown) => setMailProblem(adminErrorMessage(error)),
        );
      const firstMails = readMails();
      await Promise.race([requestSync().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, LOCAL_SYNC_LIMIT_MS))]);
      const [loadedData, loadedMetrics] = await Promise.allSettled([loadAdminData(current), loadAdminMetrics(current)]);
      if (loadedMetrics.status === 'fulfilled') setMetrics(loadedMetrics.value);
      setMetricsProblem(loadedMetrics.status === 'rejected' ? adminErrorMessage(loadedMetrics.reason) : '');
      if (loadedData.status === 'fulfilled') {
        setData(loadedData.value);
        setProblem('');
      } else if (isUnauthorized(loadedData.reason)) {
        // Lien refusé : la clé reste sur l'appareil (le serveur peut être en cours de réglage), et la session de l'application prend le relais.
        const other = current.kind === 'link' ? await findAdminAccess({ skipLink: true }) : null;
        setBusy(false);
        close('Accès refusé. Ouvre ton lien personnel, ou demande un code.', other);
        return;
      } else {
        setProblem(
          isDatabaseDown(loadedData.reason)
            ? 'La base de données ne répond pas. Si le quota gratuit du mois est atteint, elle revient le 1er du mois suivant. Les mails restent lisibles, et rien n’est perdu sur le téléphone.'
            : adminErrorMessage(loadedData.reason),
        );
      }
      // Relecture après l'envoi des données locales : les reçus qui viennent de partir figurent dans la file.
      await firstMails;
      await readMails();
      setBusy(false);
    },
    [close],
  );

  useEffect(() => {
    const open = () => void findAdminAccess().then(setAccess);
    open();
    // Lien collé dans un onglet déjà ouvert sur cette page : seul le fragment change, rien n'est rechargé.
    const onHash = () => {
      if (window.location.hash.startsWith('#/dev/admin?')) open();
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (access) void refresh(access);
  }, [access, refresh]);

  if (access === undefined) return <main className="admin-page" aria-busy="true" />;
  if (access === null) return <AdminLogin notice={notice} onOpen={setAccess} />;

  async function leave() {
    if (access?.kind === 'code') await endAdminSession(access.token);
    forgetAdminKey();
    close(access?.kind === 'link' ? 'Lien oublié sur cet appareil.' : 'Tu es déconnecté.');
  }

  const account = data?.comptes.find((item) => item.id === accountId) ?? data?.comptes[0];
  const waiting = <p className="muted small">{busy ? 'Chargement… Le serveur peut mettre une minute à se réveiller.' : 'Rien à afficher.'}</p>;

  return (
    <main className="admin-page" aria-busy={busy}>
      <header className="admin-top">
        <div>
          <h1 className="title">Mes données</h1>
          <p className="muted small">{data ? `Lu le ${formatMoment(data.serverTime)}` : ' '}</p>
        </div>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => void refresh(access)}>
          {busy ? 'Chargement…' : 'Actualiser'}
        </button>
      </header>

      <nav className="admin-tabs" aria-label="Rubriques du tableau de bord">
        <div className="segmented segmented-three">
          {TABS.map((item) => (
            <button key={item.id} type="button" aria-pressed={tab === item.id} onClick={() => setTab(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
      </nav>

      {problem && tab !== 'mails' && (
        <p className="notice" role="alert">
          {problem}
        </p>
      )}

      {tab === 'comptes' && (
        <>
          {data && data.comptes.length > 1 && (
            <div className="chips" role="group" aria-label="Compte affiché">
              {data.comptes.map((item) => (
                <button key={item.id} type="button" className="chip admin-account-chip" aria-pressed={item.id === account?.id} onClick={() => setAccountId(item.id)}>
                  {item.email}
                </button>
              ))}
            </div>
          )}
          {account ? <AccountView key={account.id} account={account} /> : !problem && waiting}
        </>
      )}

      {tab === 'mails' && mailProblem && (
        <p className="notice" role="alert">
          {emails ? `Liste non actualisée. ${mailProblem}` : mailProblem}
        </p>
      )}
      {tab === 'mails' && (emails ? <MailView emails={emails} /> : !mailProblem && waiting)}

      {tab === 'activite' && metricsProblem && !problem && (
        <p className="notice" role="alert">
          État du serveur non actualisé. {metricsProblem}
        </p>
      )}

      {tab === 'activite' && (metrics || data ? <ActivityView metrics={metrics} telemetry={data?.telemetrie ?? null} /> : !problem && waiting)}

      {access.kind !== 'app' && (
        <button type="button" className="link-button" onClick={() => void leave()}>
          {access.kind === 'link' ? 'Oublier le lien sur cet appareil' : 'Se déconnecter'}
        </button>
      )}
    </main>
  );
}
