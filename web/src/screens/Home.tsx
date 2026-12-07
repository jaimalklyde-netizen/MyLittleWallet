import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { db, type Budget, type OperationSpace, type Transaction } from '../db';
import { currentMonth, formatDayLabel, formatGNF, localDate } from '../format';
import { expensesBetween, weekStart } from '../lib/analysis';
import { alertMessage, effectiveBudgets, GLOBAL_BUDGET_ID, monthSpend } from '../lib/budgets';
import { spaceParam } from '../lib/spaces';
import { displayName, localPartOf } from '../lib/profileName';
import { nameOnline } from '../lib/ai';
import { upcoming } from '../lib/finance';
import { enablePush, postponePushPrompt, pushPromptNeeded } from '../lib/push';
import { activeTransactions, inMonth, spendingByCategory, spendingByWeekday, sumByType, WEEKDAY_LABELS } from '../lib/stats';
import { SpaceDetail } from '../features/spaces/SpaceDetail';
import { SpacePager } from '../features/spaces/SpacePager';
import { BarChart, DonutChart, ValueTable } from '../ui/Charts';
import { Carousel } from '../ui/Carousel';
import { Icon } from '../ui/Icon';
import { SyncPill } from '../ui/SyncPill';

// Notifications push : un seul appui suffit (le navigateur interdit de demander sans geste de l'utilisateur).
function PushPrompt() {
  const [visible, setVisible] = useState(pushPromptNeeded);
  const [message, setMessage] = useState('');
  if (!visible && !message) return null;

  async function activate() {
    const result = await enablePush();
    setVisible(false);
    setMessage(
      result === 'ok'
        ? 'Notifications activées : tu recevras les rappels sur ce téléphone.'
        : result === 'denied'
          ? 'Notifications refusées. Tu peux les autoriser dans les réglages du navigateur.'
          : 'Activation impossible pour le moment. Réessaie depuis Réglages.',
    );
  }

  if (!visible) {
    return (
      <p className="card" role="status">
        {message}
      </p>
    );
  }
  return (
    <section className="card" aria-labelledby="push-title">
      <h2 id="push-title" className="section-title">
        🔔 Rappels sur ce téléphone
      </h2>
      <p>Reçois les échéances et les alertes de budget, même application fermée.</p>
      <div className="actions">
        <button type="button" className="btn-primary" onClick={() => void activate()}>
          Activer
        </button>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            postponePushPrompt();
            setVisible(false);
          }}
        >
          Plus tard
        </button>
      </div>
    </section>
  );
}

// Reste du budget, ou dépassement, en clair.
function remainingLabel(budget: number, spent: number): string {
  const rest = budget - spent;
  return rest >= 0 ? `${formatGNF(rest)} restant` : `dépassé de ${formatGNF(-rest)}`;
}

function BudgetGauge({ ratio, label }: { ratio: number; label: string }) {
  const width = Math.min(1, Math.max(0, ratio)) * 100;
  return (
    <div
      className={`progress${ratio >= 1 ? ' over' : ''}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(width)}
    >
      <span style={{ width: `${width}%` }} />
    </div>
  );
}

// Rappel quotidien : ce qui manque pour une utilisation complète. Une carte par élément, à faire défiler.
// Affiché au plus une fois toutes les 24 heures ; « Plus tard » le referme jusqu'au lendemain.
const SETUP_REMINDER_KEY = 'mlw-setup-reminder-at';
const DAY_MS = 24 * 60 * 60 * 1000;

interface SetupItem {
  key: string;
  title: string;
  text: string;
}

function MissingSetupReminder({ items }: { items: SetupItem[] }) {
  const [due, setDue] = useState(() => {
    try {
      const last = Number(localStorage.getItem(SETUP_REMINDER_KEY) ?? 0);
      return Date.now() - last >= DAY_MS;
    } catch {
      return true;
    }
  });
  if (items.length === 0 || !due) return null;
  return (
    <section className="reminder-card" aria-label="Rappel de configuration">
      <Carousel
        label="Ce qui te manque pour profiter de l’application"
        items={items.map((item) => (
          <div key={item.key}>
            <p>
              <strong>{item.title}.</strong> {item.text}
            </p>
            <p className="small">
              <Link to="/reglages">Activer dans Réglages</Link>
            </p>
          </div>
        ))}
      />
      <button
        type="button"
        className="link-button"
        onClick={() => {
          try {
            localStorage.setItem(SETUP_REMINDER_KEY, String(Date.now()));
          } catch {
            // Stockage indisponible : le rappel reste fermé pour cette session.
          }
          setDue(false);
        }}
      >
        Plus tard
      </button>
    </section>
  );
}

// Accueil : glissement entre les espaces (Personnel, Investissement, Épargne, Dette). L'espace est dans l'adresse.
export function Home({ onEdit }: { onEdit: (tx: Transaction) => void }) {
  const [params, setParams] = useSearchParams();
  const space = spaceParam(params.get('espace'));
  const selectSpace = (next: OperationSpace) => setParams(next === 'personnel' ? {} : { espace: next }, { replace: true });

  const month = currentMonth();
  const today = localDate();
  const all = useLiveQuery(() => db.transactions.toArray(), [], []);
  const categories = useLiveQuery(() => db.categories.toArray(), [], []);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);
  // Prénom proposé par l'IA, une fois par adresse : sans prénom enregistré, seule la partie avant « @ » est envoyée.
  // Hors ligne ou IA indisponible : rien n'est enregistré, le prénom déduit de l'adresse reste affiché.
  const askedEmail = profile?.accountEmail ?? profile?.email;
  const needsName = profile !== undefined && !profile.firstName?.trim() && Boolean(askedEmail) && profile?.suggestedFor !== askedEmail;
  useEffect(() => {
    const local = localPartOf(askedEmail);
    if (!needsName || !askedEmail || !local) return;
    let cancelled = false;
    void nameOnline(local).then((outcome) => {
      if (cancelled || outcome.status !== 'ok') return;
      void db.profile.update('me', { suggestedName: outcome.value, suggestedFor: askedEmail });
    });
    return () => {
      cancelled = true;
    };
  }, [needsName, askedEmail]);
  const budgetRows = useLiveQuery(() => db.budgets.toArray(), [], []);
  const alerts = useLiveQuery(() => db.budgetAlerts.where('month').equals(month).toArray(), [month], []);

  const personal = activeTransactions(all);
  const monthly = inMonth(personal, month);
  const incomes = sumByType(monthly, 'entree');
  const expenses = sumByType(monthly, 'depense');
  const balance = incomes - expenses;
  const week = expensesBetween(personal, weekStart(today), today);

  // Sans catégories chargées, les libellés tomberaient tous sur « Autre » : on attend le chargement.
  const shares = categories.length > 0 ? spendingByCategory(monthly, categories) : [];
  const donutItems = shares.slice(0, 6).map((s) => ({ label: s.name, value: s.amount }));
  const topPostes = shares.slice(0, 3);
  // Dépenses par jour de la semaine, sur les jours écoulés du mois.
  const dayOfMonth = Number(today.slice(8, 10));
  const weekdays = spendingByWeekday(personal, month, dayOfMonth);
  const weekdayAverage = weekdays.averages.reduce((sum, value) => sum + value, 0) / 7;
  const recent = [...personal]
    .sort((a, b) => (a.date === b.date ? b.time.localeCompare(a.time) : b.date.localeCompare(a.date)))
    .slice(0, 5);

  const globalBudget = effectiveBudgets(budgetRows, profile?.monthlyBudget).find((b: Budget) => b.id === GLOBAL_BUDGET_ID);
  const budget = globalBudget?.amount ?? 0;
  const email = profile?.accountEmail ?? profile?.email;
  const name = displayName(profile?.firstName, email, profile?.suggestedName && profile.suggestedFor ? { name: profile.suggestedName, forEmail: profile.suggestedFor } : undefined);
  const setupItems: SetupItem[] = [
    ...(profile?.locationConsent
      ? []
      : [{ key: 'location', title: 'Localisation des opérations', text: 'Chaque saisie est repérée, pour mieux prévoir et réduire tes dépenses.' }]),
    ...(profile?.alertPercent === undefined
      ? [{ key: 'alertes', title: 'Alertes de dépenses', text: 'Un avertissement dès que tes dépenses approchent du seuil que tu choisis.' }]
      : []),
    ...(profile?.pushEnabled
      ? []
      : [{ key: 'push', title: 'Notifications push', text: 'Les alertes arrivent sur ton téléphone, même application fermée.' }]),
    ...(budget > 0
      ? []
      : [{ key: 'budget', title: 'Budget mensuel', text: 'Fixe un plafond : c’est le premier levier pour baisser tes dépenses de 10 à 50 %.' }]),
  ];
  const categoryBudgets = effectiveBudgets(budgetRows).filter((b) => b.categoryId);
  // Une ligne par budget : le seuil le plus élevé (100 % avant 80 %). Les alertes restent enregistrées.
  const sortedAlerts = [...alerts]
    .sort((a, b) => b.threshold - a.threshold || a.budgetId.localeCompare(b.budgetId))
    .filter((alert, index, list) => list.findIndex((other) => other.budgetId === alert.budgetId) === index);

  return (
    <>
      <h1 className="title">{name ? `Bonjour, ${name}` : 'Bonjour'}</h1>

      <MissingSetupReminder items={setupItems} />

      <PushPrompt />

      {upcoming(profile?.finance?.recurring ?? [], localDate()).length > 0 && (
        <section className="card" aria-labelledby="echeance-title">
          <h2 id="echeance-title" className="section-title">
            Échéances à venir
          </h2>
          <ul className="plain-list">
            {upcoming(profile?.finance?.recurring ?? [], localDate()).map((u) => (
              <li key={`${u.recurrence.id}-${u.date}`}>
                ⏰ {u.recurrence.motif} · {formatGNF(u.recurrence.amount)} le {u.date.slice(8)}/{u.date.slice(5, 7)}
              </li>
            ))}
          </ul>
          <Link to="/finances">Gérer les opérations récurrentes ›</Link>
        </section>
      )}

      <SpacePager active={space} transactions={all} onSelect={selectSpace} />
      <SyncPill />

      {space !== 'personnel' ? (
        <SpaceDetail space={space} transactions={all} categories={categories} onEdit={onEdit} />
      ) : (
        <>
          {sortedAlerts.length > 0 && (
            <Carousel
              label="Alertes de budget"
              items={sortedAlerts.map((alert) => (
                <p key={alert.id} className={`notice${alert.threshold === 100 ? ' notice-over' : ''}`} role="status">
                  {alertMessage(alert)}
                </p>
              ))}
            />
          )}

          <section className="card hero" aria-label="Solde du mois">
            <p className="muted">Solde du mois</p>
            <p className="big num">{formatGNF(balance)}</p>
            <div className="split">
              <div>
                <p className="muted">Entrées</p>
                <p className="num income">{formatGNF(incomes)}</p>
              </div>
              <div>
                <p className="muted">Dépenses</p>
                <p className="num expense">{formatGNF(expenses)}</p>
              </div>
            </div>
            {budget > 0 && (
              <div className="budget" aria-label="Budget du mois">
                <div className="budget-line">
                  <span className="muted">Budget mensuel</span>
                  <span className="num">{remainingLabel(budget, expenses)}</span>
                </div>
                <BudgetGauge ratio={expenses / budget} label="Consommation du budget mensuel" />
              </div>
            )}
          </section>

          <section className="card" aria-labelledby="semaine-title">
            <h2 id="semaine-title" className="section-title">
              Cette semaine
            </h2>
            <p className="stat num expense">{formatGNF(week)}</p>
            <p className="muted">Dépenses depuis lundi.</p>
          </section>

          {categoryBudgets.length > 0 && (
            <section className="card" aria-labelledby="budgets-cat-title">
              <h2 id="budgets-cat-title" className="section-title">
                Budgets par catégorie
              </h2>
              {categoryBudgets.map((b) => {
                const spent = monthSpend(all, month, b.categoryId);
                const name = categories.find((c) => c.id === b.categoryId)?.name ?? 'Autre';
                return (
                  <div className="budget" key={b.id}>
                    <div className="budget-line">
                      <span>{name}</span>
                      <span className="num">{remainingLabel(b.amount, spent)}</span>
                    </div>
                    <BudgetGauge ratio={spent / b.amount} label={`Consommation du budget ${name}`} />
                  </div>
                );
              })}
            </section>
          )}

          {monthly.length === 0 ? (
            <p className="empty">Aucun mouvement ce mois-ci.</p>
          ) : (
            <>
              {topPostes.length > 0 && (
                <section className="card" aria-labelledby="postes-title">
                  <h2 id="postes-title" className="section-title">
                    Principaux postes
                  </h2>
                  <ol className="rank">
                    {topPostes.map((s) => (
                      <li key={s.categoryId}>
                        <div className="rank-main">
                          <p className="row-label">{s.name}</p>
                          <p className="row-sub muted">{Math.round(s.share * 100)} % des dépenses</p>
                        </div>
                        <p className="num">{formatGNF(s.amount)}</p>
                      </li>
                    ))}
                  </ol>
                </section>
              )}

              <section className="card" aria-labelledby="repartition-title">
                <h2 id="repartition-title" className="section-title">
                  Répartition des dépenses
                </h2>
                {donutItems.length > 0 ? <DonutChart items={donutItems} /> : <p className="muted">Aucune dépense ce mois-ci.</p>}
              </section>

              <section className="card" aria-labelledby="jour-title">
                <h2 id="jour-title" className="section-title">
                  Dépenses par jour de la semaine
                </h2>
                <BarChart values={weekdays.totals} labels={[...WEEKDAY_LABELS]} average={weekdayAverage} labelEvery={1} label="Dépenses du mois par jour de la semaine" />
                <p className="muted small">Moyenne : {formatGNF(weekdayAverage)} par jour de la semaine</p>
                <ValueTable
                  caption="Dépenses du mois par jour de la semaine"
                  head={['Jour', 'Total', 'Moyenne']}
                  rows={WEEKDAY_LABELS.map((label, i) => [label, formatGNF(weekdays.totals[i]), formatGNF(weekdays.averages[i])])}
                />
              </section>
            </>
          )}

          <section className="card list" aria-label="Analyse">
            <Link to="/analyse-ia" className="row row-button" data-tour="analysis">
              <span className="row-label">Demander une analyse</span>
              <Icon name="chevron" size={18} />
            </Link>
          </section>

          {recent.length > 0 && (
            <section className="day">
              <h2 className="day-title">Derniers mouvements</h2>
              <div className="card list">
                {recent.map((t) => (
                  <button type="button" className="row row-button" key={t.id} onClick={() => onEdit(t)}>
                    <div className="row-main">
                      <p className="row-label">{t.motif}</p>
                      <p className="row-sub muted">{formatDayLabel(t.date)}</p>
                    </div>
                    <p className={`num ${t.type === 'entree' ? 'income' : 'expense'}`}>
                      {t.type === 'entree' ? '+' : '−'} {formatGNF(t.amount)}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}
