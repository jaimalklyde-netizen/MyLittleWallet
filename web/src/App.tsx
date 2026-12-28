import { useCallback, useEffect, useState } from 'react';
import { requestSync } from './lib/sync/engine';
import { enqueueLegacyTransactions } from './lib/sync/legacy';
import { syncDailyIfDue, uploadOnce } from './lib/sync/fullUpload';
import { applyRecurring } from './lib/financeStore';
import { Finances } from './screens/Finances';
import { HashRouter, NavLink, Route, Routes, useLocation, useSearchParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type OperationSpace, type Transaction } from './db';
import { SPACES, spaceParam } from './lib/spaces';
import { AssistantPanel } from './features/assistant/AssistantPanel';
import { GuidedTour } from './features/tour/GuidedTour';
import { EntryPrompts } from './features/entry/EntryPrompts';
import { ExpenseForm } from './features/expense/ExpenseForm';
import { checkBudgetAlerts } from './lib/budgetStore';
import { alertMessage } from './lib/budgets';
import { refreshPush, sendAlertPush } from './lib/push';
import { notify, refreshNativePermission } from './lib/notify';
import { isNativeApp } from './lib/native';
import { refreshReminders } from './lib/reminders';
import { reloadApp } from './lib/reload';
import { UpdateGate } from './features/update/UpdateGate';
import { Icon, type IconName } from './ui/Icon';
import { Sheet } from './ui/Sheet';
import { ToastProvider } from './ui/Toast';
import { AdminDashboard } from './screens/AdminDashboard';
import { Analyse } from './screens/Analyse';
import { AnalyseIA } from './screens/AnalyseIA';
import { Categories } from './screens/Categories';
import { History } from './screens/History';
import { Home } from './screens/Home';
import { Mashia } from './screens/Mashia';
import { Login } from './screens/Login';
import { Onboarding } from './screens/Onboarding';
import { Settings } from './screens/Settings';

// HashRouter : les adresses fonctionnent sur GitHub Pages sans configuration serveur.
export function App() {
  return (
    <ToastProvider>
      <HashRouter>
        <Shell />
      </HashRouter>
    </ToastProvider>
  );
}

function Shell() {
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);
  const transactions = useLiveQuery(() => db.transactions.toArray(), [], undefined);
  const budgetRows = useLiveQuery(() => db.budgets.toArray(), [], undefined);
  const onboarded = profile?.onboardingDone === true;
  const signedIn = Boolean(profile?.sessionToken);
  const monthlyBudget = profile?.monthlyBudget;
  const { pathname } = useLocation();

  // Alertes de budget (cahier, section 8) : recalculées à chaque changement de dépense ou de budget, hors ligne compris.
  // Une alerte n'est créée qu'une fois par budget, par mois et par seuil ; une notification système est envoyée si autorisée.
  useEffect(() => {
    if (!onboarded || transactions === undefined || budgetRows === undefined) return;
    void checkBudgetAlerts().then((due) => {
      for (const alert of due) {
        const text = alertMessage(alert);
        void notify('MyLittleWallet', text, alert.id);
        void sendAlertPush('MyLittleWallet', text, alert.id);
      }
    });
  }, [onboarded, transactions, budgetRows, monthlyBudget]);

  // Synchronisation (cahier, section 14) : au démarrage, au retour du réseau et à la reprise de l'onglet.
  useEffect(() => {
    if (!onboarded || !signedIn) return;
    // Envoi complet une fois par jour, dès qu'il y a une connexion (syncDailyIfDue), puis synchro normale.
    // Opérations récurrentes échues créées d'abord (identifiant stable : pas de doublon entre appareils).
    const resync = () => void applyRecurring().then(() => syncDailyIfDue()).then(() => requestSync());
    void enqueueLegacyTransactions().then(() => uploadOnce()).then(resync);
    void refreshPush();
    const onOnline = resync;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      resync();
      if (isNativeApp()) void refreshNativePermission().then(refreshPush); // l'autorisation a pu changer dans les réglages du téléphone
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [onboarded, signedIn]);

  // Application Android : rappels programmés sur le téléphone, recalculés quand les mouvements ou les réglages changent.
  const finance = JSON.stringify(profile?.finance);
  const alertPercent = profile?.alertPercent;
  const lastMashia = useLiveQuery(async () => {
    const rows = [...(await db.mashiaSales.toArray()), ...(await db.mashiaPurchases.toArray()), ...(await db.mashiaCharges.toArray())];
    return rows.reduce((max, row) => (row.updatedAt > max ? row.updatedAt : max), '');
  }, [], undefined);
  useEffect(() => {
    // Après une déconnexion aussi : refreshReminders annule alors les rappels déjà programmés.
    if (onboarded && transactions !== undefined && lastMashia !== undefined) void refreshReminders();
  }, [onboarded, signedIn, transactions, lastMashia, budgetRows, finance, alertPercent, monthlyBudget]);

  const [sheet, setSheet] = useState<{ open: boolean; transaction?: Transaction; space?: OperationSpace }>({ open: false });
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [entryOpen, setEntryOpen] = useState(true);
  const closeSheet = useCallback(() => setSheet({ open: false }), []);
  const closeAssistant = useCallback(() => setAssistantOpen(false), []);
  const openEdit = useCallback((transaction: Transaction) => setSheet({ open: true, transaction }), []);

  // Tableau de bord administrateur : hors connexion de l'application, il n'ouvre aucune session sur cet appareil.
  // Adresse /dev/admin (page statique qui redirige vers /#/dev/admin) ou /#/dev/admin directement.
  if (window.location.pathname.startsWith('/dev/admin') || pathname.startsWith('/dev/admin')) return <AdminDashboard />;
  if (profile === undefined) return null;
  if (!profile.onboardingDone || !profile.sessionToken) {
    return (
      <>
        {profile.onboardingDone ? <Login /> : <Onboarding />}
        <EntryPrompts signedIn={false} onOpenChange={setEntryOpen} />
        <UpdateGate blocked={entryOpen} />
      </>
    );
  }

  return (
    <div className="app">
      <button
        type="button"
        className="assistant-button"
        aria-label="Assistant Bébé Klyde"
        data-tour="assistant"
        onClick={() => setAssistantOpen(true)}
      >
        <Icon name="ai" size={20} />
      </button>
      <button type="button" className="reload-button" aria-label="Recharger l'application" title="Recharger" onClick={() => void reloadApp()}>
        <Icon name="refresh" size={20} />
      </button>

      <main className="screen">
        <Routes>
          <Route path="/" element={<Home onEdit={openEdit} />} />
          <Route path="/historique" element={<History onEdit={openEdit} />} />
          <Route path="/mashia" element={<Mashia />} />
          <Route path="/reglages" element={<Settings />} />
          <Route path="/categories" element={<Categories />} />
          <Route path="/analyse" element={<Analyse />} />
          <Route path="/analyse-ia" element={<AnalyseIA />} />
          <Route path="/finances" element={<Finances />} />
        </Routes>
      </main>

      <FabForHomeAndHistory onNew={(space) => setSheet({ open: true, space })} />

      <nav className="tabbar" aria-label="Navigation principale">
        <Tab to="/" label="Accueil" icon="home" end />
        <Tab to="/historique" label="Historique" icon="list" />
        <Tab to="/mashia" label="Mashia" icon="briefcase" tour="tab-mashia" />
        <Tab to="/reglages" label="Réglages" icon="settings" />
      </nav>

      <Sheet
        open={sheet.open}
        title={sheet.transaction ? 'Modifier le mouvement' : 'Nouvelle saisie'}
        onClose={closeSheet}
      >
        {sheet.open && (
          <>
            {/* Sélecteur d'espace toujours visible en haut (collé pendant le défilement) : changer d'espace ne change que le bas. */}
            {!sheet.transaction && (
              <div className="sheet-sticky">
                <SpaceChooser value={sheet.space ?? 'personnel'} onChange={(space) => setSheet({ open: true, space })} />
              </div>
            )}
            <ExpenseForm
              key={sheet.transaction?.id ?? 'new'}
              transaction={sheet.transaction}
              space={sheet.space}
              onDone={closeSheet}
            />
          </>
        )}
      </Sheet>

      <Sheet open={assistantOpen} title="Assistant · Bébé Klyde ❤️" onClose={closeAssistant} expandable>
        {assistantOpen && <AssistantPanel onClose={closeAssistant} />}
      </Sheet>

      <GuidedTour />
      <EntryPrompts signedIn onOpenChange={setEntryOpen} />
      <UpdateGate blocked={entryOpen || sheet.open || assistantOpen} />
    </div>
  );
}

// Le bouton « + » n'apparaît que sur l'accueil et l'historique. Sur l'accueil, la saisie vise l'espace affiché.
function FabForHomeAndHistory({ onNew }: { onNew: (space: OperationSpace) => void }) {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  if (pathname !== '/' && pathname !== '/historique') return null;
  const space = pathname === '/' ? spaceParam(params.get('espace')) : 'personnel';
  return (
    <button type="button" className="fab" aria-label="Nouvelle saisie" data-tour="new-entry" onClick={() => onNew(space)}>
      <Icon name="plus" size={28} />
    </button>
  );
}

// Espace d'une nouvelle saisie : préréglé sur l'espace affiché, modifiable dans la feuille.
function SpaceChooser({ value, onChange }: { value: OperationSpace; onChange: (space: OperationSpace) => void }) {
  return (
    <div className="chips chips-scroll" role="group" aria-label="Espace de la saisie">
      {SPACES.map((space) => (
        <button key={space.id} type="button" className="chip" aria-pressed={value === space.id} onClick={() => onChange(space.id)}>
          {space.label}
        </button>
      ))}
    </div>
  );
}

function Tab({ to, label, icon, end = false, tour }: { to: string; label: string; icon: IconName; end?: boolean; tour?: string }) {
  return (
    <NavLink to={to} end={end} className="tab" data-tour={tour}>
      <Icon name={icon} />
      <span>{label}</span>
    </NavLink>
  );
}
