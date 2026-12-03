import { useCallback, useEffect, useState } from 'react';
import { requestSync } from './lib/sync/engine';
import { HashRouter, NavLink, Route, Routes } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Transaction } from './db';
import { AssistantPanel } from './features/assistant/AssistantPanel';
import { ExpenseForm } from './features/expense/ExpenseForm';
import { checkBudgetAlerts } from './lib/budgetStore';
import { alertMessage } from './lib/budgets';
import { sendAlertPush } from './lib/push';
import { notify } from './lib/notify';
import { Icon, type IconName } from './ui/Icon';
import { Sheet } from './ui/Sheet';
import { ToastProvider } from './ui/Toast';
import { Analyse } from './screens/Analyse';
import { Categories } from './screens/Categories';
import { History } from './screens/History';
import { Home } from './screens/Home';
import { Mashia } from './screens/Mashia';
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
  const monthlyBudget = profile?.monthlyBudget;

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
    if (!onboarded) return;
    void requestSync();
    const onOnline = () => void requestSync();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void requestSync();
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [onboarded]);

  const [sheet, setSheet] = useState<{ open: boolean; transaction?: Transaction }>({ open: false });
  const [assistantOpen, setAssistantOpen] = useState(false);
  const closeSheet = useCallback(() => setSheet({ open: false }), []);
  const closeAssistant = useCallback(() => setAssistantOpen(false), []);
  const openEdit = useCallback((transaction: Transaction) => setSheet({ open: true, transaction }), []);

  if (profile === undefined) return null;
  if (!profile.onboardingDone) return <Onboarding />;

  return (
    <div className="app">
      <button
        type="button"
        className="assistant-button"
        aria-label="Assistant vocal et textuel"
        onClick={() => setAssistantOpen(true)}
      >
        <Icon name="mic" size={20} />
      </button>

      <main className="screen">
        <Routes>
          <Route path="/" element={<Home onEdit={openEdit} />} />
          <Route path="/historique" element={<History onEdit={openEdit} />} />
          <Route path="/mashia" element={<Mashia />} />
          <Route path="/reglages" element={<Settings />} />
          <Route path="/categories" element={<Categories />} />
          <Route path="/analyse" element={<Analyse />} />
        </Routes>
      </main>

      <button
        type="button"
        className="fab"
        aria-label="Nouvelle saisie"
        onClick={() => setSheet({ open: true })}
      >
        <Icon name="plus" size={28} />
      </button>

      <nav className="tabbar" aria-label="Navigation principale">
        <Tab to="/" label="Accueil" icon="home" end />
        <Tab to="/historique" label="Historique" icon="list" />
        <Tab to="/mashia" label="Mashia" icon="briefcase" />
        <Tab to="/reglages" label="Réglages" icon="settings" />
      </nav>

      <Sheet
        open={sheet.open}
        title={sheet.transaction ? 'Modifier le mouvement' : 'Nouvelle saisie'}
        onClose={closeSheet}
      >
        {sheet.open && (
          <ExpenseForm key={sheet.transaction?.id ?? 'new'} transaction={sheet.transaction} onDone={closeSheet} />
        )}
      </Sheet>

      <Sheet open={assistantOpen} title="Assistant" onClose={closeAssistant}>
        {assistantOpen && <AssistantPanel onClose={closeAssistant} />}
      </Sheet>
    </div>
  );
}

function Tab({ to, label, icon, end = false }: { to: string; label: string; icon: IconName; end?: boolean }) {
  return (
    <NavLink to={to} end={end} className="tab">
      <Icon name={icon} />
      <span>{label}</span>
    </NavLink>
  );
}
