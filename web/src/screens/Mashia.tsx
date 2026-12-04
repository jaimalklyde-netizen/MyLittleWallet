import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db, type MashiaProduct, type MashiaSale } from '../db';
import { formatDayLabel, formatGNF, localDate } from '../format';
import { chargesByNature, clientRanking, productRanking, rangeFor, revenueByWeek, summarize, type Period } from '../lib/mashia';
import { deleteMashiaRow, type MashiaKind } from '../lib/mashiaStore';
import {
  ChargeForm,
  ProductForm,
  PurchaseForm,
  SaleForm,
  SaleReceiptForm,
  WithdrawalForm,
} from '../features/mashia/MashiaForms';
import { mashiaDocument, shortDate } from '../lib/exports';
import { buildPdf } from '../lib/pdf';
import { BarChart, DonutChart, ValueTable } from '../ui/Charts';
import { PdfExport } from '../ui/PdfExport';
import { Sheet } from '../ui/Sheet';
import { useToast } from '../ui/Toast';

type FormKind = 'sale' | 'product' | 'purchase' | 'charge' | 'withdrawal' | 'receipt';

const PERIODS: { value: Period; label: string }[] = [
  { value: 'jour', label: 'Aujourd’hui' },
  { value: 'semaine', label: 'Cette semaine' },
  { value: 'mois', label: 'Ce mois' },
  { value: 'annee', label: 'Cette année' },
  { value: 'perso', label: 'Période personnalisée' },
];

const SHEET_TITLES: Record<FormKind, string> = {
  sale: 'Nouvelle vente',
  product: 'Produit',
  purchase: 'Nouvel achat',
  charge: 'Nouvelle charge',
  withdrawal: 'Prélèvement de l’exploitant',
  receipt: 'Reçu de vente',
};

// Libellé court d'une semaine pour les barres : « 30/11 ».
function weekLabel(isoDate: string): string {
  const [, month, day] = isoDate.split('-');
  return `${day}/${month}`;
}

function Indicator({ label, value, tone }: { label: string; value: string; tone?: 'expense' }) {
  return (
    <div>
      <p className="muted small">{label}</p>
      <p className={`num${tone ? ` ${tone}` : ''}`}>{value}</p>
    </div>
  );
}

export function Mashia() {
  const today = localDate();
  const toast = useToast();
  const [period, setPeriod] = useState<Period>('mois');
  const [customFrom, setCustomFrom] = useState(rangeFor('mois', today).from);
  const [customTo, setCustomTo] = useState(today);
  const [sheet, setSheet] = useState<{ kind: FormKind | null; product?: MashiaProduct; sale?: MashiaSale }>({ kind: null });

  const products = useLiveQuery(() => db.mashiaProducts.toArray(), [], []);
  const sales = useLiveQuery(() => db.mashiaSales.toArray(), [], []);
  const charges = useLiveQuery(() => db.mashiaCharges.toArray(), [], []);
  const purchases = useLiveQuery(() => db.mashiaPurchases.toArray(), [], []);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);

  const range = rangeFor(period, today, { from: customFrom, to: customTo });
  const summary = summarize(sales, charges, range);
  const weeks = revenueByWeek(sales, range);
  const margins = productRanking(sales, range, 'margin');
  const maxMargin = Math.max(1, ...margins.map((row) => row.grossMargin));
  const natures = chargesByNature(charges, range);
  const receivables = clientRanking(sales, range).filter((client) => client.receivables > 0);
  const clients = clientRanking(sales, range).slice(0, 5);

  const liveSales = sales.filter((s) => !s.deletedAt).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const liveCharges = charges.filter((c) => !c.deletedAt).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  const livePurchases = purchases.filter((p) => !p.deletedAt).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);

  async function remove(kind: MashiaKind, id: string) {
    await deleteMashiaRow(kind, id);
    toast.show({ message: 'Ligne supprimée' });
  }

  function close() {
    setSheet({ kind: null });
  }

  return (
    <>
      <h1 className="title">Mashia</h1>

      <div className="field">
        <label className="field">
          <span>Période</span>
          <select value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
            {PERIODS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        {period === 'perso' && (
          <div className="field-row">
            <label className="field">
              <span>Du</span>
              <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
            </label>
            <label className="field">
              <span>Au</span>
              <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
            </label>
          </div>
        )}
      </div>

      <section className="card hero" aria-label="Chiffre d'affaires de la période">
        <p className="muted">Chiffre d’affaires</p>
        <p className="big num">{formatGNF(summary.revenue)}</p>
        <div className="split">
          <Indicator label="Marge brute" value={formatGNF(summary.grossMargin)} />
          <Indicator label="Taux de marge" value={summary.marginRate === null ? '—' : `${summary.marginRate} %`} />
          <Indicator label="Charges" value={formatGNF(summary.charges)} tone="expense" />
          <Indicator label="Bénéfice net" value={formatGNF(summary.netProfit)} />
        </div>
        <p className="muted small">Bénéfice : résultat calculé (marge brute − charges), pas une somme encaissée.</p>
        <p className="muted small">
          Seuil de rentabilité :{' '}
          {summary.breakEven === null ? 'non calculé (marge nulle ou pas de chiffre d’affaires)' : formatGNF(summary.breakEven)}
        </p>
        <p className="muted small">Créances clients : {formatGNF(summary.receivables)}</p>
      </section>

      <div className="actions actions-row">
        <button type="button" className="btn-primary" onClick={() => setSheet({ kind: 'sale' })}>
          Vente
        </button>
        <button type="button" className="btn-secondary" onClick={() => setSheet({ kind: 'purchase' })}>
          Achat
        </button>
        <button type="button" className="btn-secondary" onClick={() => setSheet({ kind: 'charge' })}>
          Charge
        </button>
        <button type="button" className="btn-secondary" onClick={() => setSheet({ kind: 'withdrawal' })}>
          Prélèvement
        </button>
        <button type="button" className="btn-secondary" onClick={() => setSheet({ kind: 'product' })}>
          Nouveau produit
        </button>
      </div>

      <section className="card" aria-labelledby="ca-semaine-title">
        <h2 id="ca-semaine-title" className="section-title">
          Chiffre d’affaires par semaine
        </h2>
        {weeks.length === 0 ? (
          <p className="muted">Aucune vente sur la période.</p>
        ) : (
          <>
            <BarChart
              values={weeks.map((w) => w.revenue)}
              labels={weeks.map((w) => weekLabel(w.weekStart))}
              average={0}
              label="Chiffre d’affaires par semaine"
              labelEvery={1}
            />
            <ValueTable
              caption="Chiffre d’affaires par semaine"
              head={['Semaine du', 'Chiffre d’affaires']}
              rows={weeks.map((w) => [weekLabel(w.weekStart), formatGNF(w.revenue)])}
              openLabel="Voir la liste"
              closeLabel="Masquer la liste"
            />
          </>
        )}
      </section>

      <section className="card" aria-labelledby="marge-produit-title">
        <h2 id="marge-produit-title" className="section-title">
          Marge par produit
        </h2>
        {margins.length === 0 ? (
          <p className="muted">Aucune vente sur la période.</p>
        ) : (
          <ol className="rank">
            {margins.map((row) => (
              <li key={row.productId}>
                <div className="rank-main">
                  <p className="row-label">{row.name}</p>
                  <p className="row-sub muted">
                    {row.volume} vendus · marge {formatGNF(row.grossMargin)}
                  </p>
                  <div className="progress" role="progressbar" aria-label={`Marge de ${row.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((row.grossMargin / maxMargin) * 100)}>
                    <span style={{ width: `${(row.grossMargin / maxMargin) * 100}%` }} />
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="card" aria-labelledby="charges-title">
        <h2 id="charges-title" className="section-title">
          Répartition des charges
        </h2>
        {natures.length === 0 ? (
          <p className="muted">Aucune charge sur la période.</p>
        ) : (
          <>
            <DonutChart items={natures.slice(0, 6).map((n) => ({ label: n.nature, value: n.amount }))} />
            <ValueTable
              caption="Charges par nature"
              head={['Nature', 'Montant']}
              rows={natures.map((n) => [n.nature, formatGNF(n.amount)])}
              openLabel="Voir la liste"
              closeLabel="Masquer la liste"
            />
          </>
        )}
      </section>

      <section className="card" aria-labelledby="clients-title">
        <h2 id="clients-title" className="section-title">
          Clients
        </h2>
        {clients.length === 0 ? (
          <p className="muted">Aucune vente sur la période.</p>
        ) : (
          <ul className="list">
            {clients.map((client) => (
              <li key={client.name} className="row">
                <span className="row-label">{client.name}</span>
                <span className="num">{formatGNF(client.revenue)}</span>
              </li>
            ))}
          </ul>
        )}
        <h3 className="section-title">Créances</h3>
        {receivables.length === 0 ? (
          <p className="muted">Aucune créance sur la période.</p>
        ) : (
          <ul className="list">
            {receivables.map((client) => (
              <li key={client.name} className="row">
                <span className="row-label">{client.name}</span>
                <span className="num expense">{formatGNF(client.receivables)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card" aria-labelledby="ventes-title">
        <h2 id="ventes-title" className="section-title">
          Dernières ventes
        </h2>
        {liveSales.length === 0 ? (
          <p className="muted">Aucune vente enregistrée.</p>
        ) : (
          <ul className="list">
            {liveSales.slice(0, 8).map((sale) => (
              <li key={sale.id} className="row">
                <div>
                  <p className="row-label">
                    {sale.productName} × {sale.quantity}
                    {sale.client ? ` · ${sale.client}` : ''}
                  </p>
                  <p className="row-sub muted">
                    {formatDayLabel(sale.date)} · {formatGNF(sale.quantity * sale.unitPrice)}
                    {sale.amountPaid < sale.quantity * sale.unitPrice ? ' · à crédit' : ''}
                  </p>
                </div>
                <div className="chips row-actions">
                  <button type="button" className="chip" onClick={() => setSheet({ kind: 'receipt', sale })}>
                    Reçu
                  </button>
                  <button type="button" className="chip" onClick={() => void remove('sale', sale.id)}>
                    Supprimer
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card" aria-labelledby="produits-title">
        <h2 id="produits-title" className="section-title">
          Produits
        </h2>
        {products.length === 0 ? (
          <p className="muted">Aucun produit. Ajoutez-en un pour saisir des ventes.</p>
        ) : (
          <ul className="list">
            {products.map((product) => (
              <li key={product.id} className="row">
                <div>
                  <p className="row-label">
                    {product.name}
                    {product.variant ? ` ${product.variant}` : ''}
                  </p>
                  <p className="row-sub muted">
                    {formatGNF(product.usualPrice)} · coût {formatGNF(product.unitCost)}
                  </p>
                </div>
                <button type="button" className="chip" onClick={() => setSheet({ kind: 'product', product })}>
                  Modifier
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card" aria-labelledby="achats-title">
        <h2 id="achats-title" className="section-title">
          Derniers achats
        </h2>
        {livePurchases.length === 0 ? (
          <p className="muted">Aucun achat enregistré.</p>
        ) : (
          <ul className="list">
            {livePurchases.map((purchase) => (
              <li key={purchase.id} className="row">
                <div>
                  <p className="row-label">
                    {purchase.nature} · {purchase.quantity} {purchase.unit}
                  </p>
                  <p className="row-sub muted">
                    {formatDayLabel(purchase.date)} · {formatGNF(purchase.totalPrice)}
                  </p>
                </div>
                <button type="button" className="chip" onClick={() => void remove('purchase', purchase.id)}>
                  Supprimer
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card" aria-labelledby="charges-liste-title">
        <h2 id="charges-liste-title" className="section-title">
          Dernières charges
        </h2>
        {liveCharges.length === 0 ? (
          <p className="muted">Aucune charge enregistrée.</p>
        ) : (
          <ul className="list">
            {liveCharges.map((charge) => (
              <li key={charge.id} className="row">
                <div>
                  <p className="row-label">
                    {charge.nature}
                    {charge.recurring ? ' · récurrente' : ''}
                  </p>
                  <p className="row-sub muted">
                    {formatDayLabel(charge.date)} · {formatGNF(charge.amount)}
                  </p>
                </div>
                <button type="button" className="chip" onClick={() => void remove('charge', charge.id)}>
                  Supprimer
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <PdfExport
        build={() =>
          buildPdf(
            mashiaDocument(
              { period: PERIODS.find((p) => p.value === period)?.label ?? '', range, summary, sales, purchases, charges, products },
              shortDate(today),
            ),
          )
        }
        filename={`mashia-${range.from}-${range.to}.pdf`}
        subject={`Mashia : listes du ${shortDate(range.from)} au ${shortDate(range.to)}`}
        accountEmail={profile?.accountEmail}
      />

      <Sheet open={sheet.kind !== null} title={sheet.kind ? SHEET_TITLES[sheet.kind] : ''} onClose={close}>
        {sheet.kind === 'sale' && <SaleForm onDone={close} />}
        {sheet.kind === 'product' && <ProductForm product={sheet.product} onDone={close} />}
        {sheet.kind === 'purchase' && <PurchaseForm onDone={close} />}
        {sheet.kind === 'charge' && <ChargeForm onDone={close} />}
        {sheet.kind === 'withdrawal' && <WithdrawalForm onDone={close} />}
        {sheet.kind === 'receipt' && sheet.sale && (
          <SaleReceiptForm saleId={sheet.sale.id} email={profile?.email} onDone={close} />
        )}
      </Sheet>
    </>
  );
}
