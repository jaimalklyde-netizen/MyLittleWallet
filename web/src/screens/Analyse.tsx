import { useState } from 'react';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { currentMonth, formatGNF, localDate } from '../format';
import {
  cumulativeBalance,
  expensesInRange,
  RANGES,
  type Range,
  savingsRate,
  spendingByWeekday,
  topMotifs,
  WEEKDAY_LABELS,
} from '../lib/analysis';
import { effectiveBudgets } from '../lib/budgets';
import { monthlyPlan } from '../lib/monthlyPlan';
import { previousMonth, recommendations } from '../lib/optimize';
import { activeTransactions, inMonth, sumByType } from '../lib/stats';
import { BarChart, LineChart, ValueTable } from '../ui/Charts';
import { Icon } from '../ui/Icon';
import { computeWealth, detectRecurring } from '../lib/wealth';

function daysIn(month: string): number {
  const [year, value] = month.split('-').map(Number);
  return new Date(year, value, 0).getDate();
}

function money(value: number | null): string {
  return value === null ? '—' : formatGNF(value);
}

export function Analyse() {
  const [range, setRange] = useState<Range>('d30');
  const month = currentMonth();
  const previous = previousMonth(month);
  const today = localDate();
  const all = useLiveQuery(() => db.transactions.toArray(), [], []);
  const categories = useLiveQuery(() => db.categories.toArray(), [], []);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);
  const budgetRows = useLiveQuery(() => db.budgets.toArray(), [], []);
  const charges = useLiveQuery(() => db.mashiaCharges.toArray(), [], []);
  const purchases = useLiveQuery(() => db.mashiaPurchases.toArray(), [], []);

  const ranked = topMotifs(expensesInRange(all, range, today), 10);
  const monthly = inMonth(activeTransactions(all), month);
  const incomes = sumByType(monthly, 'entree');
  const expenses = sumByType(monthly, 'depense');
  const rate = savingsRate(incomes, expenses);
  const recs = recommendations({
    transactions: all,
    categories,
    budgets: effectiveBudgets(budgetRows, profile?.monthlyBudget),
    month,
  });

  const weekday = spendingByWeekday(all, month);
  // Plan du mois : objectif de baisse par poste (toutes les sorties d'argent, espaces et Mashia compris).
  const plan = monthlyPlan({ transactions: all, categories, charges, purchases }, month);
  const planRatio = plan && plan.targetTotal > 0 ? plan.spentTotal / plan.targetTotal : 0;

  // Solde cumulé : mois courant jusqu'à aujourd'hui, mois précédent en entier.
  const span = Math.max(daysIn(month), daysIn(previous));
  const dayNow = Number(today.slice(8, 10));
  const currentCumul = cumulativeBalance(all, month, daysIn(month));
  const previousCumul = cumulativeBalance(all, previous, daysIn(previous));
  const dayLabels = Array.from({ length: span }, (_, i) => String(i + 1));
  const currentSeries = dayLabels.map((_, i) => (i < dayNow && i < currentCumul.length ? currentCumul[i] : null));
  const previousSeries = dayLabels.map((_, i) => (i < previousCumul.length ? previousCumul[i] : null));

  return (
    <>
      <Link to="/" className="back-link">
        ‹ Accueil
      </Link>
      <h1 className="title">Analyse</h1>

      <WealthCard transactions={all} />
      <Link to="/finances" className="btn-secondary finance-link">
        Récurrences, objectifs, dettes et portefeuilles ›
      </Link>

      {plan && (
        <section className="card" aria-labelledby="plan-title">
          <h2 id="plan-title" className="section-title">
            Plan du mois
          </h2>
          <p className="stat num">−{plan.reductionPercent} %</p>
          <p>
            Objectif : {formatGNF(plan.targetTotal)} de dépenses, contre {formatGNF(plan.baselineTotal)} le mois précédent. Économie visée :{' '}
            {formatGNF(plan.savingTotal)}.
          </p>
          <div className={`progress${planRatio > 1 ? ' over' : ''}`} role="progressbar" aria-label="Dépenses du mois par rapport à l’objectif" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(1, planRatio) * 100)}>
            <span style={{ width: `${Math.min(1, planRatio) * 100}%` }} />
          </div>
          <p className="muted small">
            Dépensé ce mois : {formatGNF(plan.spentTotal)} sur {formatGNF(plan.targetTotal)}.
          </p>
          <ValueTable
            defaultOpen
            caption="Objectifs par poste"
            head={['Poste', 'Objectif', 'Dépensé', 'Baisse visée']}
            rows={plan.lines.map((line) => [line.name, formatGNF(line.target), formatGNF(line.spent), line.fixed ? 'fixe' : `${Math.round(line.rate * 100)} %`])}
          />
          <p className="muted small">
            Baisse visée entre 10 % et 50 % par poste, selon son poids le mois précédent. Les remboursements de dette et les charges Mashia récurrentes restent au niveau du mois précédent (fixe). L’épargne n’est pas comptée. Le plan propose, il n’impose rien.
          </p>
        </section>
      )}

      <section className="card" aria-labelledby="top-title">
        <h2 id="top-title" className="section-title">
          Plus grosses dépenses
        </h2>
        <div className="segmented segmented-range" role="group" aria-label="Période">
          {RANGES.map((opt) => (
            <button key={opt.value} type="button" aria-pressed={range === opt.value} onClick={() => setRange(opt.value)}>
              {opt.label}
            </button>
          ))}
        </div>
        {ranked.length === 0 ? (
          <p className="muted small">Aucune dépense sur cette période.</p>
        ) : (
          <ol className="rank">
            {ranked.map((m, i) => (
              <li key={m.key}>
                <div className="rank-main">
                  <p className="row-label">
                    {i + 1}. {m.label}
                  </p>
                  <p className="row-sub muted">
                    {m.count} {m.count > 1 ? 'opérations' : 'opération'} · {Math.round(m.share * 100)} % du total
                  </p>
                  <div className="progress">
                    <span style={{ width: `${m.share * 100}%` }} />
                  </div>
                </div>
                <p className="num">{formatGNF(m.amount)}</p>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="card" aria-labelledby="reco-title">
        <h2 id="reco-title" className="section-title">
          Conseils
        </h2>
        {recs.length === 0 ? (
          <p className="muted">Aucun conseil ce mois-ci : rien ne dépasse les repères.</p>
        ) : (
          recs.map((r) => (
            <article className="reco" key={r.id}>
              <p>{r.fact}</p>
              <p className="num reco-saving">Économie estimée : {formatGNF(r.saving)}</p>
              <p className="reco-action">{r.action}</p>
            </article>
          ))
        )}
      </section>

      <section className="card list" aria-label="Analyse du mois">
        <Link to="/analyse-ia" className="row row-button">
          <span className="row-label">Analyse du mois : prévisions et conseils chiffrés</span>
          <Icon name="chevron" size={18} />
        </Link>
      </section>

      <section className="card" aria-labelledby="epargne-title">
        <h2 id="epargne-title" className="section-title">
          Taux d’épargne
        </h2>
        {rate === null ? (
          <p className="muted">Pas d’entrée ce mois-ci : le taux ne peut pas être calculé.</p>
        ) : (
          <>
            <p className="stat num">{Math.round(rate * 100)} %</p>
            <p className="muted">
              {formatGNF(incomes - expenses)} non dépensés sur {formatGNF(incomes)} d’entrées ce mois-ci.
            </p>
          </>
        )}
      </section>

      <section className="card" aria-labelledby="solde-title">
        <h2 id="solde-title" className="section-title">
          Solde cumulé
        </h2>
        <LineChart
          labels={dayLabels}
          label="Solde cumulé du mois, comparé au mois précédent"
          series={[
            { label: 'Ce mois-ci', values: currentSeries, color: 'var(--accent)' },
            { label: 'Mois précédent', values: previousSeries, color: 'var(--text-2)', dashed: true },
          ]}
        />
        <p className="muted small">Trait plein : ce mois-ci. Trait pointillé : mois précédent.</p>
        <ValueTable
          caption="Solde cumulé par jour"
          head={['Jour', 'Ce mois-ci', 'Mois précédent']}
          rows={dayLabels.map((day, i) => [day, money(currentSeries[i]), money(previousSeries[i])])}
        />
      </section>

      <section className="card" aria-labelledby="semaine-jours-title">
        <h2 id="semaine-jours-title" className="section-title">
          Dépenses par jour de la semaine
        </h2>
        <BarChart
          values={weekday}
          labels={WEEKDAY_LABELS}
          average={0}
          label="Dépenses par jour de la semaine, ce mois-ci"
          labelEvery={1}
        />
        <ValueTable
          caption="Dépenses par jour de la semaine, ce mois-ci"
          head={['Jour', 'Dépenses']}
          rows={WEEKDAY_LABELS.map((day, i) => [day, formatGNF(weekday[i])])}
        />
      </section>
    </>
  );
}

// Patrimoine net (épargne + placements - dettes) et dépenses qui reviennent chaque mois.
function WealthCard({ transactions }: { transactions: Parameters<typeof computeWealth>[0] }) {
  const wealth = computeWealth(transactions);
  const recurring = detectRecurring(transactions).slice(0, 5);
  return (
    <section className="card" aria-labelledby="wealth-title">
      <h2 id="wealth-title" className="section-title">
        Patrimoine
      </h2>
      <p className="stat num">{formatGNF(wealth.net)}</p>
      <p className="muted small">
        Épargne {formatGNF(wealth.savings)} · Placements {formatGNF(wealth.investments)} · Dettes {formatGNF(wealth.debt)}
      </p>
      {recurring.length > 0 && (
        <>
          <h3 className="section-title">Dépenses qui reviennent chaque mois</h3>
          <ul className="plain-list">
            {recurring.map((item) => (
              <li key={item.motif}>
                {item.motif} : environ {formatGNF(item.typical)} par mois ({item.months} mois)
              </li>
            ))}
          </ul>
          <p className="muted small">Vérifie qu’elles te servent encore : un abonnement oublié coûte chaque mois.</p>
        </>
      )}
    </section>
  );
}
