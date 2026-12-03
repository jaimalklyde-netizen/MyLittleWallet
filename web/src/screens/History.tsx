import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db, type Transaction } from '../db';
import { currentMonth, formatDayLabel, formatGNF, localDate } from '../format';
import { normalizeMotif } from '../lib/normalize';
import { activeTransactions, daysBetween } from '../lib/stats';

type Period = 'today' | 'week' | 'month' | 'all';
type Kind = 'all' | 'depense' | 'entree';

const PERIODS: { value: Period; label: string }[] = [
  { value: 'today', label: "Aujourd'hui" },
  { value: 'week', label: '7 jours' },
  { value: 'month', label: 'Ce mois' },
  { value: 'all', label: 'Tout' },
];

const KINDS: { value: Kind; label: string }[] = [
  { value: 'all', label: 'Tous' },
  { value: 'depense', label: 'Dépenses' },
  { value: 'entree', label: 'Entrées' },
];

function inPeriod(t: Transaction, period: Period): boolean {
  const today = localDate();
  if (period === 'today') return t.date === today;
  if (period === 'week') {
    const ago = daysBetween(t.date, today);
    return ago >= 0 && ago <= 6;
  }
  if (period === 'month') return t.date.startsWith(currentMonth());
  return true;
}

// Historique : filtres, recherche dans le motif, toucher une ligne pour modifier.
export function History({ onEdit }: { onEdit: (tx: Transaction) => void }) {
  const [period, setPeriod] = useState<Period>('month');
  const [kind, setKind] = useState<Kind>('all');
  const [query, setQuery] = useState('');

  const all = useLiveQuery(() => db.transactions.toArray(), [], []);
  const categories = useLiveQuery(() => db.categories.toArray(), [], []);
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));

  const needle = normalizeMotif(query);
  const filtered = activeTransactions(all).filter(
    (t) =>
      inPeriod(t, period) &&
      (kind === 'all' || t.type === kind) &&
      (needle === '' || normalizeMotif(t.motif).includes(needle)),
  );
  const groups = groupByDate(filtered);

  return (
    <>
      <h1 className="title">Historique</h1>

      <div className="search">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Rechercher un motif"
          aria-label="Rechercher un motif"
          autoComplete="off"
        />
      </div>

      <div className="chips chips-scroll" role="group" aria-label="Période">
        {PERIODS.map((p) => (
          <button key={p.value} type="button" className="chip" aria-pressed={period === p.value} onClick={() => setPeriod(p.value)}>
            {p.label}
          </button>
        ))}
      </div>
      <div className="segmented segmented-three" role="group" aria-label="Type">
        {KINDS.map((k) => (
          <button key={k.value} type="button" aria-pressed={kind === k.value} onClick={() => setKind(k.value)}>
            {k.label}
          </button>
        ))}
      </div>

      {groups.length === 0 && <p className="empty">Aucun mouvement pour ces filtres.</p>}

      {groups.map(([date, items]) => (
        <section key={date} className="day">
          <h2 className="day-title">{formatDayLabel(date)}</h2>
          <div className="card list">
            {items.map((t) => (
              <button type="button" className="row row-button" key={t.id} onClick={() => onEdit(t)}>
                <div className="row-main">
                  <p className="row-label">{t.motif}</p>
                  <p className="row-sub muted">{t.categoryId ? (categoryName.get(t.categoryId) ?? '') : ''}</p>
                </div>
                <p className={`num ${t.type === 'entree' ? 'income' : 'expense'}`}>
                  {t.type === 'entree' ? '+' : '−'} {formatGNF(t.amount)}
                </p>
              </button>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

function groupByDate(items: Transaction[]): [string, Transaction[]][] {
  const sorted = [...items].sort((a, b) => (a.date === b.date ? b.time.localeCompare(a.time) : b.date.localeCompare(a.date)));
  const map = new Map<string, Transaction[]>();
  for (const t of sorted) {
    const bucket = map.get(t.date);
    if (bucket) bucket.push(t);
    else map.set(t.date, [t]);
  }
  return [...map.entries()];
}
