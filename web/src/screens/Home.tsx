import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useNavigate } from 'react-router';
import { db, type Budget, type Transaction } from '../db';
import { currentMonth, formatDayLabel, formatGNF, localDate } from '../format';
import { expensesBetween, weekStart } from '../lib/analysis';
import { alertMessage, effectiveBudgets, GLOBAL_BUDGET_ID, monthSpend } from '../lib/budgets';
import { activeTransactions, inMonth, spendingByCategory, spendingByDay, sumByType } from '../lib/stats';
import { BarChart, DonutChart, ValueTable } from '../ui/Charts';
import { Icon } from '../ui/Icon';
import { SyncPill } from '../ui/SyncPill';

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

export function Home({ onEdit }: { onEdit: (tx: Transaction) => void }) {
  const navigate = useNavigate();
  const month = currentMonth();
  const today = localDate();
  const all = useLiveQuery(() => db.transactions.toArray(), [], []);
  const categories = useLiveQuery(() => db.categories.toArray(), [], []);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);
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
  const daily = spendingByDay(monthly, month);
  const dayLabels = daily.map((_, i) => String(i + 1));
  const dayOfMonth = Number(today.slice(8, 10));
  const average = dayOfMonth > 0 ? expenses / dayOfMonth : 0;
  const recent = [...personal]
    .sort((a, b) => (a.date === b.date ? b.time.localeCompare(a.time) : b.date.localeCompare(a.date)))
    .slice(0, 5);

  const globalBudget = effectiveBudgets(budgetRows, profile?.monthlyBudget).find((b: Budget) => b.id === GLOBAL_BUDGET_ID);
  const budget = globalBudget?.amount ?? 0;
  const categoryBudgets = effectiveBudgets(budgetRows).filter((b) => b.categoryId);
  // Une ligne par budget : le seuil le plus élevé (100 % avant 80 %). Les alertes restent enregistrées.
  const sortedAlerts = [...alerts]
    .sort((a, b) => b.threshold - a.threshold || a.budgetId.localeCompare(b.budgetId))
    .filter((alert, index, list) => list.findIndex((other) => other.budgetId === alert.budgetId) === index);

  return (
    <>
      <h1 className="title">Accueil</h1>

      <div className="segmented segmented-two" role="group" aria-label="Espace">
        <button type="button" aria-pressed={true}>
          Personnel
        </button>
        <button type="button" aria-pressed={false} onClick={() => navigate('/mashia')}>
          Mashia
        </button>
      </div>
      <SyncPill />

      {sortedAlerts.length > 0 && (
        <section className="alerts" aria-label="Alertes de budget">
          {sortedAlerts.map((alert) => (
            <p key={alert.id} className={`notice${alert.threshold === 100 ? ' notice-over' : ''}`} role="status">
              {alertMessage(alert)}
            </p>
          ))}
        </section>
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
              Dépenses par jour
            </h2>
            <BarChart values={daily} labels={dayLabels} average={average} />
            <p className="muted small">Moyenne : {formatGNF(average)} par jour</p>
            <ValueTable
              caption="Dépenses par jour du mois"
              head={['Jour', 'Dépenses']}
              rows={daily.map((value, i) => [dayLabels[i], formatGNF(value)])}
            />
          </section>
        </>
      )}

      <section className="card list" aria-label="Analyse">
        <Link to="/analyse" className="row row-button">
          <span className="row-label">Analyse et conseils</span>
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
  );
}
