import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type OperationSpace, type Transaction } from '../db';
import { formatGNF, localDate } from '../format';
import { amortization, goalProgress, upcoming, walletLines, type Recurrence, type SavingsGoal } from '../lib/finance';
import { applyRecurring, updateFinance } from '../lib/financeStore';
import { computeWealth } from '../lib/wealth';
import { parseStatement, reconcile, type Reconciliation } from '../lib/statement';
import { createTransaction } from '../lib/transactions';

const SPACES: { value: OperationSpace; label: string }[] = [
  { value: 'personnel', label: 'Personnel' },
  { value: 'investissement', label: 'Investissement' },
  { value: 'epargne', label: 'Épargne' },
  { value: 'dette', label: 'Dette' },
];

function amountOf(text: string): number {
  return Math.round(Number(text.replace(/[\s .]/g, '').replace(',', '.')) || 0);
}

export function Finances() {
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);
  const transactions = useLiveQuery(() => db.transactions.toArray(), [], []);
  const finance = profile?.finance ?? {};
  const today = localDate();
  const wealth = computeWealth(transactions);

  return (
    <>
      <Link to="/analyse" className="back-link">
        ‹ Analyse
      </Link>
      <h1 className="title">Finances</h1>
      <RecurringCard recurring={finance.recurring ?? []} modes={profile?.paymentModes ?? []} today={today} />
      <GoalsCard goals={finance.goals ?? []} savings={wealth.savings} today={today} />
      <DebtCard debt={wealth.debt} monthly={finance.debtMonthly} rate={finance.debtRate} today={today} />
      <WalletsCard
        lines={walletLines(transactions, profile?.paymentModes ?? [], finance.walletChecks)}
        transactions={transactions}
        today={today}
      />
    </>
  );
}

function RecurringCard({ recurring, modes, today }: { recurring: Recurrence[]; modes: string[]; today: string }) {
  const [motif, setMotif] = useState('');
  const [amount, setAmount] = useState('');
  const [day, setDay] = useState('1');
  const [type, setType] = useState<Recurrence['type']>('depense');
  const [space, setSpace] = useState<OperationSpace>('personnel');
  const [mode, setMode] = useState('');
  const next = upcoming(recurring, today);

  async function add(event: FormEvent) {
    event.preventDefault();
    const value = amountOf(amount);
    if (!motif.trim() || value <= 0) return;
    const item: Recurrence = {
      id: crypto.randomUUID(),
      type,
      amount: value,
      motif: motif.trim(),
      space,
      paymentMode: mode || undefined,
      day: Math.min(28, Math.max(1, Number(day) || 1)),
      from: today.slice(0, 7),
      active: true,
    };
    await updateFinance((f) => ({ ...f, recurring: [...(f.recurring ?? []), item] }));
    await applyRecurring();
    setMotif('');
    setAmount('');
  }

  const toggle = (id: string) =>
    void updateFinance((f) => ({ ...f, recurring: (f.recurring ?? []).map((r) => (r.id === id ? { ...r, active: !r.active } : r)) }));
  const remove = (id: string) => {
    if (window.confirm('Supprimer cette opération récurrente ? Les opérations déjà créées restent.')) {
      void updateFinance((f) => ({ ...f, recurring: (f.recurring ?? []).filter((r) => r.id !== id) }));
    }
  };

  return (
    <section className="card" aria-labelledby="rec-title">
      <h2 id="rec-title" className="section-title">
        Opérations récurrentes
      </h2>
      <p className="muted small">Loyer, salaire, abonnements : créés automatiquement chaque mois au jour choisi.</p>
      {next.length > 0 && (
        <p className="tip-line" role="status">
          ⏰ Bientôt : {next.map((u) => `${u.recurrence.motif} (${formatGNF(u.recurrence.amount)}) le ${u.date.slice(8)}/${u.date.slice(5, 7)}`).join(', ')}
        </p>
      )}
      <ul className="plain-list">
        {recurring.map((r) => (
          <li key={r.id} className="finance-row">
            <span>
              {r.type === 'entree' ? '➕' : '➖'} {r.motif} · {formatGNF(r.amount)} · le {r.day}
              {r.active ? '' : ' (en pause)'}
            </span>
            <span className="finance-actions">
              <button type="button" className="link-button small" onClick={() => toggle(r.id)}>
                {r.active ? 'Pause' : 'Reprendre'}
              </button>
              <button type="button" className="link-button small" onClick={() => remove(r.id)}>
                Supprimer
              </button>
            </span>
          </li>
        ))}
      </ul>
      <form onSubmit={(e) => void add(e)}>
        <label className="field">
          <span>Motif</span>
          <input value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Loyer" />
        </label>
        <label className="field">
          <span>Montant (GNF)</span>
          <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="500 000" />
        </label>
        <label className="field">
          <span>Jour du mois (1 à 28)</span>
          <input inputMode="numeric" value={day} onChange={(e) => setDay(e.target.value)} />
        </label>
        <label className="field">
          <span>Sens</span>
          <select value={type} onChange={(e) => setType(e.target.value as Recurrence['type'])}>
            <option value="depense">Sortie</option>
            <option value="entree">Entrée</option>
          </select>
        </label>
        <label className="field">
          <span>Espace</span>
          <select value={space} onChange={(e) => setSpace(e.target.value as OperationSpace)}>
            {SPACES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        {modes.length > 0 && (
          <label className="field">
            <span>Portefeuille</span>
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="">Non précisé</option>
              {modes.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="submit" className="btn-secondary">
          Ajouter
        </button>
      </form>
    </section>
  );
}

function GoalsCard({ goals, savings, today }: { goals: SavingsGoal[]; savings: number; today: string }) {
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [by, setBy] = useState('');
  let left = savings;

  async function add(event: FormEvent) {
    event.preventDefault();
    const value = amountOf(target);
    if (!name.trim() || value <= 0 || !by) return;
    await updateFinance((f) => ({ ...f, goals: [...(f.goals ?? []), { id: crypto.randomUUID(), name: name.trim(), target: value, by }] }));
    setName('');
    setTarget('');
  }

  const remove = (id: string) => {
    if (window.confirm('Supprimer cet objectif ?')) void updateFinance((f) => ({ ...f, goals: (f.goals ?? []).filter((g) => g.id !== id) }));
  };

  return (
    <section className="card" aria-labelledby="goals-title">
      <h2 id="goals-title" className="section-title">
        Objectifs d’épargne
      </h2>
      <p className="muted small">Ton épargne ({formatGNF(savings)}) est répartie dans l’ordre des objectifs.</p>
      <ul className="plain-list">
        {goals.map((g) => {
          const p = goalProgress(g, left, today);
          left = Math.max(0, left - g.target);
          return (
            <li key={g.id} className="finance-goal">
              <div className="finance-row">
                <strong>{g.name}</strong>
                <button type="button" className="link-button small" onClick={() => remove(g.id)}>
                  Supprimer
                </button>
              </div>
              <div className="meter" role="progressbar" aria-label={g.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.percent}>
                <span style={{ width: `${p.percent}%` }} />
              </div>
              <p className="muted small">
                {p.percent} % de {formatGNF(g.target)}
                {p.missing > 0 ? ` · mets de côté ${formatGNF(p.perMonth)} par mois pendant ${p.monthsLeft} mois` : ' · atteint 🎉'}
              </p>
            </li>
          );
        })}
      </ul>
      <form onSubmit={(e) => void add(e)}>
        <label className="field">
          <span>Objectif</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Voyage, fonds d’urgence…" />
        </label>
        <label className="field">
          <span>Montant visé (GNF)</span>
          <input inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value)} />
        </label>
        <label className="field">
          <span>Pour le</span>
          <input type="date" className="date-input" value={by} min={today} onChange={(e) => setBy(e.target.value)} />
        </label>
        <button type="submit" className="btn-secondary">
          Ajouter l’objectif
        </button>
      </form>
    </section>
  );
}

function DebtCard({ debt, monthly, rate, today }: { debt: number; monthly?: number; rate?: number; today: string }) {
  const [value, setValue] = useState(monthly ? String(monthly) : '');
  const [rateText, setRateText] = useState(rate ? String(rate) : '');
  const [showAll, setShowAll] = useState(false);
  const plan = amortization(debt, monthly ?? 0, rate ?? 0, today);
  const rows = plan ? (showAll ? plan.rows : plan.rows.slice(0, 6)) : [];
  return (
    <section className="card" aria-labelledby="debt-title">
      <h2 id="debt-title" className="section-title">
        Remboursement des dettes
      </h2>
      <p className="stat num">{formatGNF(debt)}</p>
      <p className="muted small">Reste à rembourser (emprunts reçus moins remboursements, espace Dette).</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const parsedRate = Number(rateText.replace(',', '.'));
          void updateFinance((f) => ({
            ...f,
            debtMonthly: amountOf(value) || undefined,
            debtRate: Number.isFinite(parsedRate) && parsedRate > 0 ? parsedRate : undefined,
          }));
        }}
      >
        <label className="field">
          <span>Je rembourse chaque mois (GNF)</span>
          <input inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <label className="field">
          <span>Taux d’intérêt annuel (%, 0 si aucun)</span>
          <input inputMode="decimal" value={rateText} onChange={(e) => setRateText(e.target.value)} placeholder="0" />
        </label>
        <button type="submit" className="btn-secondary">
          Calculer l’échéancier
        </button>
      </form>
      {debt > 0 && (monthly ?? 0) > 0 && !plan && (
        <p className="tip-line">⚠️ Cette mensualité ne couvre pas les intérêts : la dette ne baisserait jamais. Augmente-la.</p>
      )}
      {plan && (
        <>
          <p className="tip-line">
            Fin : {plan.rows.at(-1)!.month.slice(5)}/{plan.rows.at(-1)!.month.slice(0, 4)}, dans {plan.rows.length} mois · intérêts totaux{' '}
            {formatGNF(plan.totalInterest)}.
          </p>
          <div className="table-scroll">
            <table className="value-table">
              <thead>
                <tr>
                  <th scope="col">Mois</th>
                  <th scope="col">Versé</th>
                  <th scope="col">Intérêts</th>
                  <th scope="col">Reste</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.month}>
                    <td>
                      {r.month.slice(5)}/{r.month.slice(2, 4)}
                    </td>
                    <td className="num">{formatGNF(r.payment)}</td>
                    <td className="num">{formatGNF(r.interest)}</td>
                    <td className="num">{formatGNF(r.remaining)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {plan.rows.length > 6 && (
            <button type="button" className="link-button small" onClick={() => setShowAll(!showAll)}>
              {showAll ? 'Réduire' : `Voir les ${plan.rows.length} mois`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

function WalletsCard({ lines, transactions, today }: { lines: ReturnType<typeof walletLines>; transactions: Transaction[]; today: string }) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  if (lines.length === 0) {
    return (
      <section className="card">
        <h2 className="section-title">Portefeuilles</h2>
        <p className="muted small">Ajoute tes modes de paiement (Espèces, Orange Money, banque) dans les réglages.</p>
      </section>
    );
  }
  return (
    <section className="card" aria-labelledby="wallets-title">
      <h2 id="wallets-title" className="section-title">
        Portefeuilles
      </h2>
      <p className="muted small">Compare le solde calculé à ton vrai solde (relevé, appli Orange Money) : un écart signale un oubli.</p>
      <ul className="plain-list">
        {lines.map((line) => (
          <li key={line.mode} className="finance-goal">
            <div className="finance-row">
              <strong>{line.mode}</strong>
              <span className="num">{formatGNF(line.computed)}</span>
            </div>
            {line.gap !== undefined && (
              <p className={`small ${line.gap === 0 ? 'muted' : 'tip-line'}`}>
                Réel {formatGNF(line.real ?? 0)} le {line.checkedAt}
                {line.gap === 0 ? ' · tout correspond ✅' : ` · écart ${formatGNF(line.gap)} : une opération manque peut-être`}
              </p>
            )}
            <form
              className="finance-row"
              onSubmit={(e) => {
                e.preventDefault();
                const real = amountOf(drafts[line.mode] ?? '');
                void updateFinance((f) => ({ ...f, walletChecks: { ...(f.walletChecks ?? {}), [line.mode]: { real, at: today } } }));
              }}
            >
              <input
                aria-label={`Solde réel ${line.mode}`}
                inputMode="numeric"
                placeholder="Solde réel"
                value={drafts[line.mode] ?? ''}
                onChange={(e) => setDrafts({ ...drafts, [line.mode]: e.target.value })}
              />
              <button type="submit" className="btn-secondary">
                Vérifier
              </button>
            </form>
            <StatementImport mode={line.mode} transactions={transactions} />
          </li>
        ))}
      </ul>
    </section>
  );
}

// Relevé CSV d'un portefeuille : rapprochement avec les opérations, et ajout des lignes oubliées.
function StatementImport({ mode, transactions }: { mode: string; transactions: Transaction[] }) {
  const [result, setResult] = useState<Reconciliation | null>(null);
  const [error, setError] = useState('');
  const [added, setAdded] = useState(0);

  async function read(file: File | undefined) {
    if (!file) return;
    setError('');
    setAdded(0);
    try {
      setResult(reconcile(parseStatement(await file.text()), transactions, mode));
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : 'Relevé illisible.');
    }
  }

  async function addMissing() {
    if (!result) return;
    for (const row of result.missingInApp) {
      await createTransaction({
        type: row.amount > 0 ? 'entree' : 'depense',
        amount: Math.abs(row.amount),
        motif: row.label || 'Opération du relevé',
        date: row.date,
        paymentMode: mode,
        note: 'Ajouté depuis le relevé',
      });
    }
    setAdded(result.missingInApp.length);
    setResult({ ...result, matched: result.matched + result.missingInApp.length, missingInApp: [] });
  }

  return (
    <div className="statement">
      <label className="chip file-chip">
        Importer un relevé (CSV)
        <input type="file" accept=".csv,text/csv,text/plain" hidden onChange={(e) => void read(e.target.files?.[0])} />
      </label>
      {error && (
        <p className="tip-line" role="alert">
          {error}
        </p>
      )}
      {added > 0 && <p className="muted small">{added} opération(s) ajoutée(s) depuis le relevé ✅</p>}
      {result && (
        <div role="status">
          <p className="muted small">{result.matched} ligne(s) du relevé retrouvée(s) dans l’app.</p>
          {result.missingInApp.length > 0 && (
            <>
              <p className="small">Dans le relevé mais pas dans l’app :</p>
              <ul className="plain-list small">
                {result.missingInApp.map((row, i) => (
                  <li key={`${row.date}-${i}`}>
                    {row.date.slice(8)}/{row.date.slice(5, 7)} · {row.label || 'sans libellé'} · {formatGNF(row.amount)}
                  </li>
                ))}
              </ul>
              <button type="button" className="btn-secondary" onClick={() => void addMissing()}>
                Ajouter ces {result.missingInApp.length} opération(s)
              </button>
            </>
          )}
          {result.missingInStatement.length > 0 && (
            <>
              <p className="small">Dans l’app mais pas dans le relevé (vérifie le portefeuille ou un doublon) :</p>
              <ul className="plain-list small">
                {result.missingInStatement.map((t) => (
                  <li key={t.id}>
                    {t.date.slice(8)}/{t.date.slice(5, 7)} · {t.motif} · {formatGNF(t.type === 'entree' ? t.amount : -t.amount)}
                  </li>
                ))}
              </ul>
            </>
          )}
          {result.missingInApp.length === 0 && result.missingInStatement.length === 0 && (
            <p className="muted small">Tout correspond ✅</p>
          )}
        </div>
      )}
    </div>
  );
}
