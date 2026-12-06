import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { formatGNF, localDate } from '../format';
import { analysisOnline, type AiOutcome } from '../lib/ai';
import { buildAnalysisRequest, type AnalysisRequest } from '../lib/analysisRequest';
import { RELIABILITY_LABEL, spokenText, TREND_LABEL, type AnalysisReport } from '../lib/analysisReport';
import { analysisDocument } from '../lib/exports';
import { isSpeechOutputSupported, speak, stopSpeaking } from '../lib/assistant/speech';
import { buildPdf } from '../lib/pdf';
import { ValueTable } from '../ui/Charts';
import { Icon } from '../ui/Icon';
import { PdfExport } from '../ui/PdfExport';

const UNAVAILABLE: Record<Exclude<AiOutcome<AnalysisReport>['status'], 'ok'>, string> = {
  non_configure: 'Analyse indisponible : ce serveur n’est pas relié à cet appareil.',
  indisponible: 'Analyse indisponible pour l’instant. Connectez-vous, puis réessayez.',
  hors_ligne: 'Pas de connexion : l’analyse se calcule sur le serveur. Réessayez quand le réseau revient.',
};

// Les données partent vers le serveur seulement après l'ouverture de cette page, sur demande explicite de l'utilisateur.
async function loadRequest(): Promise<AnalysisRequest> {
  const [transactions, categories, budgets, profile] = await Promise.all([
    db.transactions.toArray(),
    db.categories.toArray(),
    db.budgets.toArray(),
    db.profile.get('me'),
  ]);
  const today = localDate();
  return buildAnalysisRequest({
    transactions,
    categories,
    budgets,
    monthlyBudget: profile?.monthlyBudget,
    month: today.slice(0, 7),
    today,
  });
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

export function AnalyseIA() {
  const [outcome, setOutcome] = useState<AiOutcome<AnalysisReport> | null>(null);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);
  const started = useRef(false);

  const run = useCallback(async () => {
    setOutcome(null);
    try {
      setOutcome(await analysisOnline(await loadRequest()));
    } catch {
      setOutcome({ status: 'indisponible' });
    }
  }, []);

  // Une seule demande à l'ouverture de la page (le mode strict de React exécute l'effet deux fois en développement).
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run();
  }, [run]);

  // La lecture s'arrête en quittant la page.
  useEffect(() => () => stopSpeaking(), []);

  return (
    <>
      <Link to="/" className="back-link">
        ‹ Accueil
      </Link>
      <h1 className="title">Analyse du mois</h1>
      <p className="muted small">Calculée sur le serveur à partir de vos totaux du mois, sans le détail de vos mouvements.</p>

      {outcome === null && (
        <p className="muted" role="status">
          Analyse en cours…
        </p>
      )}

      {outcome !== null && outcome.status !== 'ok' && (
        <section className="card" aria-live="polite">
          <p>{UNAVAILABLE[outcome.status]}</p>
          <div className="actions">
            <button type="button" className="btn-secondary" onClick={() => void run()}>
              Réessayer
            </button>
          </div>
        </section>
      )}

      <section className="card list" aria-label="Détails">
        <Link to="/analyse" className="row row-button">
          <span className="row-label">Détails et classements du mois</span>
          <Icon name="chevron" size={18} />
        </Link>
      </section>

      {outcome !== null && outcome.status === 'ok' && <Report report={outcome.value} accountEmail={profile?.accountEmail} onRefresh={() => void run()} />}

      <p className="muted small">
        Ces conseils sont calculés à partir de tes seules saisies. Ce n’est pas un conseil financier personnalisé ni réglementé.
      </p>
    </>
  );
}

function Report({ report, accountEmail, onRefresh }: { report: AnalysisReport; accountEmail?: string; onRefresh: () => void }) {
  const [speaking, setSpeaking] = useState(false);
  const { descriptive: d, predictive: p } = report;

  function toggleSpeech() {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    speak(spokenText(report), () => setSpeaking(false));
  }

  return (
    <>
      <section className="card" aria-labelledby="analysis-summary-title">
        <h2 id="analysis-summary-title" className="section-title">
          Résumé
        </h2>
        <p>{report.summary}</p>
        {report.highlights.map((line) => (
          <p key={line}>{line}</p>
        ))}
        <p className="muted small">
          {report.source === 'ia' ? 'Rédigé par l’IA ; chaque chiffre a été vérifié contre les calculs.' : 'Rédigé automatiquement à partir des calculs.'}
        </p>
        <div className="actions">
          {isSpeechOutputSupported() && (
            <button type="button" className="btn-secondary" onClick={toggleSpeech}>
              {speaking ? 'Arrêter la lecture' : 'Lire à voix haute'}
            </button>
          )}
          <button type="button" className="btn-secondary" onClick={onRefresh}>
            Actualiser
          </button>
        </div>
      </section>

      <section className="card" aria-labelledby="analysis-past-title">
        <h2 id="analysis-past-title" className="section-title">
          Ce qui s’est passé
        </h2>
        <ValueTable
          defaultOpen
          caption="Indicateurs du mois"
          head={['Indicateur', 'Valeur']}
          rows={[
            ['Entrées', formatGNF(d.incomes)],
            ['Dépenses', formatGNF(d.expenses)],
            ['Solde', formatGNF(d.balance)],
            ['Taux d’épargne', d.savingsRate === null ? 'Pas d’entrée' : `${d.savingsRate} %`],
            ['Dépenses par rapport au mois précédent', d.expenseChange === null ? '—' : `${signed(d.expenseChange)} %`],
          ]}
        />
        {/* Tableaux toujours affichés : sans donnée, la valeur par défaut est visible (0, « — »). */}
        <ValueTable
          defaultOpen
          caption="Postes principaux du mois"
          head={['Poste', 'Montant', 'Part']}
          rows={
            d.topCategories.length > 0
              ? d.topCategories.map((c) => [c.name, formatGNF(c.amount), c.share === null ? '—' : `${c.share} %`])
              : [['Aucun poste ce mois-ci', formatGNF(0), '—']]
          }
        />
        <ValueTable
          defaultOpen
          caption="Budgets du mois"
          head={['Budget', 'Dépensé', 'Situation']}
          rows={
            d.budgets.length > 0
              ? d.budgets.map((b) => [
                  b.name,
                  formatGNF(b.spent),
                  b.over > 0 ? `Dépassé de ${formatGNF(b.over)}` : b.percent === null ? '—' : `${b.percent} % utilisé`,
                ])
              : [['Aucun budget défini', formatGNF(0), '—']]
          }
        />
      </section>

      <section className="card" aria-labelledby="analysis-future-title">
        <h2 id="analysis-future-title" className="section-title">
          Ce qui est prévu
        </h2>
        {p.closed ? (
          <p>Mois clos : {formatGNF(p.projectedExpenses)} de dépenses.</p>
        ) : (
          <p>
            Au rythme actuel (jour {p.daysElapsed} sur {p.daysInMonth}) : {formatGNF(p.projectedExpenses)} de dépenses, solde prévu{' '}
            {formatGNF(p.projectedBalance)}.
          </p>
        )}
        {p.trend && (
          <p>
            Mois suivant, selon la tendance des {p.trend.months} derniers mois : {formatGNF(p.trend.nextExpenses)} de dépenses (tendance{' '}
            {TREND_LABEL[p.trend.direction]}).
          </p>
        )}
        <p className="muted small">
          Fiabilité de la projection : {RELIABILITY_LABEL[p.reliability]}. Projection indicative, pas une promesse.
        </p>
      </section>

      <section className="card" aria-labelledby="analysis-todo-title">
        <h2 id="analysis-todo-title" className="section-title">
          Ce qu’il faut faire
        </h2>
        {report.prescriptive.length === 0 ? (
          <p className="muted">Rien à corriger : les repères sont respectés ce mois-ci.</p>
        ) : (
          report.prescriptive.map((item, index) => (
            <article className="reco" key={`${index}-${item.fact}`}>
              <p>{item.fact}</p>
              <p className="num reco-saving">Économie estimée : {formatGNF(item.saving)} par mois</p>
              <p className="reco-action">{item.action}</p>
            </article>
          ))
        )}
      </section>

      <PdfExport
        build={() => buildPdf(analysisDocument(report, localDate()))}
        filename={`analyse-${report.month}.pdf`}
        subject={`Analyse du mois : ${report.monthLabel}`}
        accountEmail={accountEmail}
      />
    </>
  );
}
