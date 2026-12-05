import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db, type Transaction } from '../db';
import { currentMonth, formatDayLabel, formatGNF, localDate } from '../format';
import { InvoiceForm } from '../features/invoice/InvoiceForm';
import { historyDocument, shortDate } from '../lib/exports';
import { normalizeMotif } from '../lib/normalize';
import { buildPdf } from '../lib/pdf';
import { allOperations, operationSpaceOf, spaceInfo } from '../lib/spaces';
import { priceAdvice } from '../lib/unitPrice';
import { daysBetween } from '../lib/stats';
import { PdfExport } from '../ui/PdfExport';
import { Sheet } from '../ui/Sheet';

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

// Historique : filtres, recherche dans le motif, toucher une ligne pour modifier, « Facture » pour une facture, export PDF de la liste.
export function History({ onEdit }: { onEdit: (tx: Transaction) => void }) {
  const [period, setPeriod] = useState<Period>('month');
  const [kind, setKind] = useState<Kind>('all');
  const [query, setQuery] = useState('');
  const [invoiceFor, setInvoiceFor] = useState<Transaction | null>(null);

  const all = useLiveQuery(() => db.transactions.toArray(), [], []);
  const categories = useLiveQuery(() => db.categories.toArray(), [], []);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));

  const needle = normalizeMotif(query);
  const filtered = allOperations(all).filter(
    (t) =>
      inPeriod(t, period) &&
      (kind === 'all' || t.type === kind) &&
      (needle === '' || normalizeMotif(t.motif).includes(needle)),
  );
  const groups = groupByDate(filtered);
  const today = localDate();
  const periodLabel = PERIODS.find((p) => p.value === period)?.label ?? '';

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

      <div>
        <PdfExport
          tour="history-export"
          build={() =>
            buildPdf(
              historyDocument(
                {
                  period: periodLabel,
                  transactions: filtered,
                  categoryName: (id?: string) => (id ? categoryName.get(id) : undefined) ?? 'Autre',
                },
                shortDate(today),
              ),
            )
          }
          filename={`historique-${today}.pdf`}
          subject={`Historique du ${shortDate(today)}`}
          accountEmail={profile?.accountEmail}
        />
      </div>

      {groups.length === 0 && <p className="empty">Aucun mouvement pour ces filtres.</p>}

      {groups.map(([date, items]) => (
        <section key={date} className="day">
          <h2 className="day-title">{formatDayLabel(date)}</h2>
          <div className="card list">
            {items.map((t) => (
              <div className="row history-row" key={t.id}>
                <button type="button" className="row-button history-open" onClick={() => onEdit(t)}>
                  <div className="row-main">
                    <p className="row-label">{t.motif}</p>
                    <p className="row-sub muted">{rowSubtitle(t, t.categoryId ? (categoryName.get(t.categoryId) ?? '') : '')}</p>
                    {/* Conseil d'optimisation de la carte : seulement quand une économie est chiffrée. */}
                    {(() => {
                      const advice = priceAdvice(t, all);
                      return advice?.kind === 'cheaper' ? (
                        <p className="tip-line">
                          <span className="tip-saving">Économie possible : {formatGNF(advice.saving)}</span>
                        </p>
                      ) : null;
                    })()}
                  </div>
                  <p className={`num ${t.type === 'entree' ? 'income' : 'expense'}`}>
                    {t.type === 'entree' ? '+' : '−'} {formatGNF(t.amount)}
                  </p>
                </button>
                <button
                  type="button"
                  className="chip history-invoice"
                  onClick={() => setInvoiceFor(t)}
                  aria-label={`Facture pour ${t.motif || 'ce mouvement'}`}
                >
                  Facture
                </button>
              </div>
            ))}
          </div>
        </section>
      ))}

      <Sheet open={invoiceFor !== null} title="Facture" onClose={() => setInvoiceFor(null)}>
        {invoiceFor && (
          <InvoiceForm
            transaction={invoiceFor}
            categoryName={categoryName.get(invoiceFor.categoryId ?? '') ?? 'Prestation'}
            issuer={profile?.firstName}
            accountEmail={profile?.accountEmail}
            onDone={() => setInvoiceFor(null)}
          />
        )}
      </Sheet>
    </>
  );
}

// Sous-titre d'une ligne : l'espace (sauf personnel), puis la catégorie.
function rowSubtitle(t: Transaction, category: string): string {
  const space = operationSpaceOf(t.space);
  if (space === 'personnel') return category;
  return [spaceInfo(space).label, category].filter(Boolean).join(' · ');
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
