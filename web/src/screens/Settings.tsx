import { useEffect, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { relaunchTour } from '../features/tour/GuidedTour';
import { setBudget } from '../lib/budgetStore';
import { GLOBAL_BUDGET_ID } from '../lib/budgets';
import { categoriesOfSpace } from '../lib/spaces';
import { isValidEmail } from '../lib/email';
import { notificationPermission, requestNotificationPermission } from '../lib/notify';
import { enablePush, pushConfigured, pushSupported, type PushResult } from '../lib/push';
import { getSyncSnapshot, subscribeSync, type SyncSnapshot } from '../lib/sync/engine';
import { Icon } from '../ui/Icon';
import { isStoragePersistent } from '../persist';
import { logout } from '../lib/auth';
import { LogoutWarning } from '../ui/LogoutWarning';
import { createBackup, parseBackup, restoreBackup } from '../lib/backup';
import { saveFile } from '../lib/documents';
import { isNativeApp } from '../lib/native';
import { requestSync } from '../lib/sync/engine';
import { VersionsCard } from '../features/update/VersionsCard';
import { readThemePref, THEME_OPTIONS, writeThemePref, type ThemePref } from '../theme';

export function Settings() {
  const [theme, setTheme] = useState<ThemePref>(readThemePref);
  const [persistent, setPersistent] = useState<boolean | null>(null);
  const [permission, setPermission] = useState(notificationPermission);
  const [pushMessage, setPushMessage] = useState('');
  const [alertDraft, setAlertDraft] = useState<string | null>(null);
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);
  const budgetRows = useLiveQuery(() => db.budgets.toArray(), [], []);
  const categories = useLiveQuery(() => db.categories.toArray(), [], []);
  const sync = useSyncExternalStore(subscribeSync, getSyncSnapshot);
  const navigate = useNavigate();

  useEffect(() => {
    void isStoragePersistent().then(setPersistent);
  }, []);

  function choose(pref: ThemePref) {
    setTheme(pref);
    writeThemePref(pref);
  }

  function setAssistantFlag(field: 'assistantSpeak' | 'assistantAutoSave', value: boolean) {
    const changes = field === 'assistantSpeak' ? { assistantSpeak: value } : { assistantAutoSave: value };
    void db.profile.update('me', changes);
  }

  async function askNotifications() {
    setPermission(await requestNotificationPermission());
  }

  async function activatePush() {
    const result: PushResult = await enablePush();
    setPermission(notificationPermission());
    const messages: Record<PushResult, string> = {
      ok: 'Notifications sur ce téléphone activées.',
      unsupported: 'Ce navigateur ne permet pas les notifications push.',
      unconfigured: 'Notifications push non configurées pour cette version de l’application.',
      denied: isNativeApp()
        ? 'Notifications refusées. Autorise-les dans Réglages du téléphone, Applications, MyLittleWallet, Notifications.'
        : 'Notifications refusées. Autorisez-les dans les réglages du navigateur.',
      error: 'Activation impossible pour le moment. Réessayez avec une connexion internet.',
    };
    setPushMessage(messages[result]);
  }

  // Pourcentage des entrées du mois au-delà duquel une alerte est envoyée. Vide : pas d'alerte.
  function saveAlertPercent(raw: string) {
    const value = Math.round(Number(raw));
    const valid = raw.trim() !== '' && value >= 1 && value <= 200;
    void db.profile.update('me', { alertPercent: valid ? value : undefined });
    setAlertDraft(null);
  }

  // Localisation : consentement ici ou à la création du compte. Retirer le consentement arrête les relevés.
  function setLocationConsent(value: boolean) {
    void db.profile.update('me', { locationConsent: value });
  }

  async function signOut() {
    setLoggingOut(true);
    await logout();
    setLoggingOut(false);
    setConfirmingLogout(false);
  }

  // Budget global : ligne « global » ou, à défaut, montant saisi à l'onboarding.
  const globalAmount = budgetRows.find((b) => b.id === GLOBAL_BUDGET_ID)?.amount ?? profile?.monthlyBudget ?? 0;
  // Budgets : seulement les dépenses du quotidien (les catégories des autres espaces n'y entrent pas).
  const expenseCategories = categoriesOfSpace(categories, 'personnel').filter((c) => c.active && c.kind === 'depense');

  return (
    <>
      <h1 className="title" data-tour="settings-title">
        Réglages
      </h1>

      <section className="card" aria-labelledby="compte-title">
        <h2 id="compte-title" className="section-title">
          Compte
        </h2>
        <p className="muted">
          Connectée avec <span className="num">{profile?.accountEmail ?? profile?.email ?? 'une adresse non renseignée'}</span>.
          Vos données et vos réglages restent sur cet appareil et sur le serveur.
        </p>
        <div className="field">
          <span>Localiser chaque opération</span>
          <div className="segmented segmented-two" role="group" aria-label="Localiser chaque opération">
            <button type="button" aria-pressed={profile?.locationConsent !== true} onClick={() => setLocationConsent(false)}>
              Non
            </button>
            <button type="button" aria-pressed={profile?.locationConsent === true} onClick={() => setLocationConsent(true)}>
              Oui
            </button>
          </div>
        </div>
        <p className="muted small">
          Avec votre accord, la position est enregistrée à chaque saisie, pour mieux prévoir vos dépenses. Chaque opération
          peut aussi être localisée à la demande depuis l’historique.
        </p>
      </section>

      <section className="card" aria-labelledby="theme-title">
        <h2 id="theme-title" className="section-title">
          Thème
        </h2>
        <div className="segmented" role="group" aria-label="Thème">
          {THEME_OPTIONS.map((opt) => (
            <button key={opt.value} type="button" aria-pressed={theme === opt.value} onClick={() => choose(opt.value)}>
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      <section className="card" aria-labelledby="budgets-title">
        <h2 id="budgets-title" className="section-title">
          Budgets
        </h2>
        <p className="muted">Montants en GNF, par mois. Laisser vide : pas de budget. Enregistré à la sortie du champ.</p>
        <div className="form">
          <BudgetField key={`global:${globalAmount}`} label="Budget mensuel global" value={globalAmount} onSave={(v) => void setBudget(undefined, v)} />
          {expenseCategories.map((c) => {
            const amount = budgetRows.find((b) => b.categoryId === c.id)?.amount ?? 0;
            return (
              <BudgetField
                key={`${c.id}:${amount}`}
                label={`Budget ${c.name}`}
                value={amount}
                onSave={(v) => void setBudget(c.id, v)}
              />
            );
          })}
        </div>
      </section>

      <section className="card" aria-labelledby="notif-title">
        <h2 id="notif-title" className="section-title">
          Notifications
        </h2>
        <p className="muted">
          {permission === 'unsupported'
            ? 'Ce navigateur ne permet pas les notifications. Les alertes restent affichées sur l’accueil.'
            : permission === 'granted'
              ? 'Notifications système activées pour les alertes de budget.'
              : permission === 'denied'
                ? 'Notifications refusées sur cet appareil. Les alertes restent affichées sur l’accueil.'
                : 'Les alertes restent affichées sur l’accueil. Une notification système peut aussi être envoyée. Sur iPhone, installez d’abord l’application sur l’écran d’accueil.'}
        </p>
        {permission === 'default' && (
          <button type="button" className="btn-secondary" onClick={() => void askNotifications()}>
            Autoriser les notifications
          </button>
        )}
      </section>

      <section className="card" aria-labelledby="alerte-title">
        <h2 id="alerte-title" className="section-title">
          Alerte de dépenses
        </h2>
        <p className="muted">
          Une alerte (mail, notification) quand les dépenses du mois atteignent ce pourcentage des entrées du mois.
        </p>
        <label className="field">
          <span>Pourcentage des entrées (%)</span>
          <input
            inputMode="numeric"
            value={alertDraft ?? (profile?.alertPercent !== undefined ? String(profile.alertPercent) : '')}
            onChange={(e) => setAlertDraft(e.target.value.replace(/\D/g, '').slice(0, 3))}
            onBlur={(e) => saveAlertPercent(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') saveAlertPercent(e.currentTarget.value);
            }}
            placeholder="Aucune alerte"
          />
        </label>
        {pushSupported() && !profile?.pushEnabled && (
          <button type="button" className="btn-secondary" disabled={!pushConfigured()} onClick={() => void activatePush()}>
            Activer les alertes sur ce téléphone
          </button>
        )}
        {profile?.pushEnabled && <p className="muted">Notifications sur ce téléphone : activées.</p>}
        {pushMessage && <p className="muted" role="status">{pushMessage}</p>}
      </section>

      <section className="card" aria-labelledby="assistant-title">
        <h2 id="assistant-title" className="section-title">
          Assistant
        </h2>
        <div className="field">
          <span>Lire les réponses à voix haute</span>
          <div className="segmented segmented-two" role="group" aria-label="Lire les réponses à voix haute">
            <button type="button" aria-pressed={profile?.assistantSpeak !== true} onClick={() => setAssistantFlag('assistantSpeak', false)}>
              Non
            </button>
            <button type="button" aria-pressed={profile?.assistantSpeak === true} onClick={() => setAssistantFlag('assistantSpeak', true)}>
              Oui
            </button>
          </div>
        </div>
        <div className="field">
          <span>Enregistrer directement les saisies</span>
          <div className="segmented segmented-two" role="group" aria-label="Enregistrer directement les saisies">
            <button type="button" aria-pressed={profile?.assistantAutoSave !== true} onClick={() => setAssistantFlag('assistantAutoSave', false)}>
              Non
            </button>
            <button type="button" aria-pressed={profile?.assistantAutoSave === true} onClick={() => setAssistantFlag('assistantAutoSave', true)}>
              Oui
            </button>
          </div>
        </div>
        <p className="muted">Par défaut, l'assistant résume la saisie et attend votre validation.</p>
      </section>

      <section className="card" aria-labelledby="email-title">
        <h2 id="email-title" className="section-title">
          Reçus et alertes par email
        </h2>
        <EmailField key={profile?.email ?? ''} value={profile?.email ?? ''} />
        <p className="muted">
          Adresse de réception des reçus et des alertes de budget. Les emails sont envoyés par le serveur, jamais depuis
          cet appareil.
        </p>
        <p className="muted small" role="status">
          {serverLine(sync)}
        </p>
      </section>

      <OnlineCopyCard />
      <BackupCard />

      <section className="card list" aria-label="Gestion des données">
        <Link to="/categories" className="row row-button">
          <span className="row-label">Catégories</span>
          <Icon name="chevron" size={18} />
        </Link>
      </section>

      <section className="card" aria-labelledby="storage-title">
        <h2 id="storage-title" className="section-title">
          Données sur cet appareil
        </h2>
        <p className="muted">
          {persistent === null
            ? 'Vérification du stockage…'
            : persistent
              ? 'Stockage protégé contre la suppression automatique.'
              : 'Stockage non protégé : exportez une sauvegarde régulièrement.'}
        </p>
      </section>

      <section className="card" aria-labelledby="visite-title">
        <h2 id="visite-title" className="section-title">
          Visite guidée
        </h2>
        <p className="muted small">Revoir la présentation des espaces, du bouton +, de l’analyse, de l’historique et de Bébé Klyde.</p>
        <div className="actions">
          <button type="button" className="btn-secondary" onClick={() => void relaunchTour().then(() => navigate('/'))}>
            Revoir la visite
          </button>
        </div>
      </section>

      <VersionsCard />

      <section className="card logout-card" aria-labelledby="logout-title">
        <h2 id="logout-title" className="section-title">
          Déconnexion
        </h2>
        {!confirmingLogout ? (
          <button type="button" className="btn-danger" onClick={() => setConfirmingLogout(true)}>
            Se déconnecter
          </button>
        ) : (
          <div role="alertdialog" aria-labelledby="logout-question" aria-describedby="logout-detail">
            <p id="logout-question">Voulez-vous vraiment vous déconnecter ?</p>
            <p className="muted small" id="logout-detail">
              Vos données, votre compte et vos réglages restent sur cet appareil. À la prochaine connexion, vous reprenez là où
              vous vous êtes arrêtée.
            </p>
            <LogoutWarning />
            <div className="onboarding-actions">
              <button type="button" className="btn-danger" disabled={loggingOut} onClick={() => void signOut()}>
                {loggingOut ? 'Déconnexion…' : 'Oui, me déconnecter'}
              </button>
              <button type="button" className="btn-secondary" disabled={loggingOut} onClick={() => setConfirmingLogout(false)}>
                Annuler
              </button>
            </div>
          </div>
        )}
      </section>
    </>
  );
}

// Ligne d'état du serveur, sans jargon : ce que l'utilisateur peut attendre.
function serverLine(sync: SyncSnapshot): string {
  switch (sync.status) {
    case 'off':
      return 'Serveur non configuré sur cet appareil : les données restent sur cet appareil.';
    case 'offline':
      return 'Serveur injoignable pour l’instant. Les données restent sur cet appareil.';
    case 'waking':
      return 'Service en réveil : la synchronisation reprendra dans un instant.';
    case 'expired':
      return 'Reconnexion nécessaire pour synchroniser. Vos données restent sur cet appareil.';
    case 'signed-out':
      return 'Connectez-vous pour envoyer vos données au serveur.';
    case 'unconfigured':
      return 'Serveur non configuré pour la synchronisation.';
    default:
      break;
  }
  if (sync.features && !sync.features.email) return 'Serveur joignable. Envoi d’email non configuré sur le serveur.';
  return sync.features?.email ? 'Serveur joignable. Envoi d’email disponible.' : 'Serveur joignable.';
}

// Adresse de réception : enregistrée à la sortie du champ. Vide : adresse retirée. Invalide : rien n'est enregistré.
function EmailField({ value }: { value: string }) {
  const [text, setText] = useState(value);
  const [error, setError] = useState('');

  function commit() {
    const trimmed = text.trim();
    if (trimmed === '') {
      setError('');
      if (value) void db.profile.update('me', { email: undefined });
      return;
    }
    if (!isValidEmail(trimmed)) {
      setError('Adresse email invalide.');
      return;
    }
    setError('');
    if (trimmed !== value) void db.profile.update('me', { email: trimmed });
  }

  return (
    <label className="field">
      <span>Adresse de réception</span>
      <input
        type="email"
        value={text}
        placeholder="Aucune"
        maxLength={254}
        autoComplete="email"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      {error && (
        <span className="receipt-error" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

// Champ de budget : enregistré à la sortie du champ ou sur Entrée. Vide ou 0 : pas de budget.
function BudgetField({ label, value, onSave }: { label: string; value: number; onSave: (amount: number) => void }) {
  const [text, setText] = useState(value > 0 ? String(value) : '');

  function commit() {
    const amount = Number(text) || 0;
    if (amount !== value) onSave(amount);
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') e.currentTarget.blur();
  }

  return (
    <label className="field">
      <span>{label}</span>
      <input
        inputMode="numeric"
        value={text}
        placeholder="Aucun"
        onChange={(e) => setText(e.target.value.replace(/\D/g, ''))}
        onBlur={commit}
        onKeyDown={onKey}
      />
    </label>
  );
}

// Copie en ligne : ce qui n'est pas encore parti vers le serveur (et la copie Google Sheets qui en découle).
function OnlineCopyCard() {
  const pending = useLiveQuery(() => db.outbox.where('status').equals('pending').count(), [], 0);
  const refused = useLiveQuery(() => db.outbox.where('status').equals('failed').count(), [], 0);

  return (
    <section className="card" aria-labelledby="online-title">
      <h2 id="online-title" className="section-title">
        Copie en ligne
      </h2>
      <p className="muted">
        Chaque saisie est envoyée au serveur, qui tient une copie de secours dans une feuille Google. L’appareil reste la source principale.
      </p>
      <p className="muted small" role="status">
        {refused > 0
          ? `${refused} élément(s) refusé(s) par le serveur : ils ne sont pas en ligne pour le moment.`
          : pending > 0
            ? `${pending} élément(s) en attente d’envoi au serveur.`
            : 'Aucun élément en attente d’envoi au serveur.'}
      </p>
      <p className="muted small">Envoi automatique : une fois par jour, dès qu’il y a une connexion.</p>
    </section>
  );
}

// Sauvegarde dans un fichier (à garder hors du téléphone) et restauration : rien n'est effacé à la restauration.
function BackupCard() {
  const [status, setStatus] = useState('');

  async function download() {
    const backup = await createBackup();
    const bytes = new TextEncoder().encode(JSON.stringify(backup));
    await saveFile(bytes, `mylittlewallet-${backup.exportedAt.slice(0, 10)}.json`, 'application/json');
    setStatus(isNativeApp() ? 'Sauvegarde préparée. Garde-la hors du téléphone (Drive, mail).' : 'Sauvegarde téléchargée. Garde-la hors du téléphone (Drive, mail).');
  }

  async function restore(file: File | undefined) {
    if (!file) return;
    try {
      const changed = await restoreBackup(parseBackup(await file.text()));
      void requestSync();
      setStatus(changed > 0 ? `${changed} élément(s) restauré(s).` : 'Rien à restaurer : tout est déjà à jour.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Restauration impossible.');
    }
  }

  return (
    <section className="card" aria-labelledby="backup-title">
      <h2 id="backup-title" className="section-title">
        Sauvegarde
      </h2>
      <p className="muted">Un fichier avec toutes tes données : mouvements, réglages, opérations récurrentes et photos de reçus. La restauration ajoute ce qui manque, sans rien effacer.</p>
      <button type="button" className="btn-secondary" onClick={() => void download()}>
        Télécharger une sauvegarde
      </button>
      <label className="btn-secondary file-button">
        Restaurer une sauvegarde
        <input type="file" accept="application/json,.json" hidden onChange={(e) => void restore(e.target.files?.[0])} />
      </label>
      {status && (
        <p className="muted small" role="status">
          {status}
        </p>
      )}
    </section>
  );
}
