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
import { analyseOnline, type AiOutcome, type Recommendation } from '../lib/ai';
import { effectiveBudgets, GLOBAL_BUDGET_ID, monthSpend } from '../lib/budgets';
import { previousMonth, recommendations } from '../lib/optimize';
import { activeTransactions, inMonth, sumByType } from '../lib/stats';
import { BarChart, LineChart, ValueTable } from '../ui/Charts';

function daysIn(month: string): number {
  const [year, value] = month.split('-').map(Number);
  return new Date(year, value, 0).getDate();
}

function money(value: number | null): string {
  return value === null ? '—' : formatGNF(value);
}

// Résultat de l'analyse IA. Chaque issue a son message ; l'écran local reste utilisable dans tous les cas.
function AiResult({ outcome }: { outcome: AiOutcome<Recommendation[]> }) {
  if (outcome.status === 'non_configure') {
    return <p className="muted">Analyse IA non configurée : ce serveur n’est pas relié à cet appareil.</p>;
  }
  if (outcome.status === 'indisponible') {
    return <p className="muted">Analyse IA indisponible pour l’instant. Les conseils ci-dessus restent valables.</p>;
  }
  if (outcome.status === 'hors_ligne') {
    return <p className="muted">Pas de connexion : l’analyse en ligne n’est pas joignable.</p>;
  }
  if (outcome.value.length === 0) {
    return <p className="muted">Aucun conseil supplémentaire pour ce mois.</p>;
  }
  return (
    <>
      {outcome.value.map((r, i) => (
        <article className="reco" key={`${i}-${r.fact}`}>
          <p>{r.fact}</p>
          <p className="num reco-saving">Économie estimée : {formatGNF(r.saving)}</p>
          <p className="reco-action">{r.action}</p>
        </article>
      ))}
    </>
  );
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
  const [ai, setAi] = useState<AiOutcome<Recommendation[]> | null>(null);
  const [asking, setAsking] = useState(false);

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

  // Analyse IA : seuls des totaux agrégés partent vers le serveur, jamais le détail des mouvements.
  const expenseCategories = categories.filter((c) => c.active && c.kind === 'depense');
  const aiPayload = {
    month,
    incomes,
    expenses,
    categories: expenseCategories
      .map((c) => ({ name: c.name, amount: monthSpend(all, month, c.id), previousAmount: monthSpend(all, previous, c.id) }))
      .filter((c) => c.amount > 0 || c.previousAmount > 0)
      .slice(0, 30),
    budgets: effectiveBudgets(budgetRows, profile?.monthlyBudget)
      .map((b) => ({
        name: b.id === GLOBAL_BUDGET_ID ? 'Budget mensuel' : (categories.find((c) => c.id === b.categoryId)?.name ?? 'Budget'),
        amount: b.amount,
      }))
      .slice(0, 30),
  };

  async function askAnalysis() {
    setAsking(true);
    setAi(await analyseOnline(aiPayload));
    setAsking(false);
  }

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

      <section className="card" aria-labelledby="ai-title">
        <h2 id="ai-title" className="section-title">
          Analyse IA
        </h2>
        <p className="muted small">
          Calculée à partir de vos totaux du mois, sans le détail de vos mouvements. Demandée seulement sur votre action.
        </p>
        <button type="button" className="btn-secondary" disabled={asking} onClick={() => void askAnalysis()}>
          {asking ? 'Analyse en cours…' : 'Demander une analyse'}
        </button>
        {ai && <AiResult outcome={ai} />}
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
