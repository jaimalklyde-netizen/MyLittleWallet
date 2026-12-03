// Contenu des PDF : listes Mashia, historique, facture. Fonctions pures : elles ne lisent ni n'écrivent rien.
// Les montants sont formatés ici ; le signe « − » devient « - » (hors WinAnsi).

import type { MashiaCharge, MashiaProduct, MashiaPurchase, MashiaSale, Transaction } from '../db';
import { formatGNF } from '../format';
import { operationSpaceOf, SPACES, spaceInfo } from './spaces';
import { saleTotal, type DateRange, type Summary } from './mashia';
import { RELIABILITY_LABEL, TREND_LABEL, type AnalysisReport } from './analysisReport';
import type { PdfDocument, PdfSection, PdfTable } from './pdf';

// Date courte, sans ambiguïté : 02/12/2026.
export function shortDate(iso: string): string {
  return iso.split('-').reverse().join('/');
}

function plainAmount(amount: number): string {
  return formatGNF(amount).replace('−', '-');
}

// Tableau, ou une phrase quand il n'y a rien à lister.
function listing(heading: string, table: PdfTable): PdfSection {
  if (table.rows.length === 0) return { heading, lines: ['Aucune ligne sur cette période.'] };
  return { heading, table };
}

export interface MashiaExportInput {
  period: string;
  range: DateRange;
  summary: Summary;
  sales: MashiaSale[];
  purchases: MashiaPurchase[];
  charges: MashiaCharge[];
  products: MashiaProduct[];
}

export function mashiaDocument(input: MashiaExportInput, generatedOn: string): PdfDocument {
  const within = (date: string) => date >= input.range.from && date <= input.range.to;
  const byDate = <T extends { date: string }>(items: T[]) => items.filter((item) => within(item.date)).sort((a, b) => a.date.localeCompare(b.date));
  const sales = byDate(input.sales.filter((sale) => !sale.deletedAt));
  const purchases = byDate(input.purchases.filter((purchase) => !purchase.deletedAt));
  const charges = byDate(input.charges.filter((charge) => !charge.deletedAt));
  const products = input.products.filter((product) => product.active);
  const { summary } = input;

  return {
    title: 'Mashia : listes et résumé',
    subtitle: `${input.period} · du ${shortDate(input.range.from)} au ${shortDate(input.range.to)} · édité le ${generatedOn}`,
    sections: [
      {
        heading: 'Résumé',
        lines: [
          `Chiffre d’affaires : ${plainAmount(summary.revenue)}`,
          `Marge brute : ${plainAmount(summary.grossMargin)}`,
          `Charges : ${plainAmount(summary.charges)}`,
          `Bénéfice net (marge brute moins charges) : ${plainAmount(summary.netProfit)}`,
          `Créances clients : ${plainAmount(summary.receivables)}`,
        ],
      },
      listing(`Ventes (${sales.length})`, {
        head: ['Date', 'Produit', 'Client', 'Qté', 'Total', 'Payé'],
        rows: sales.map((sale) => [
          shortDate(sale.date),
          sale.productName,
          sale.client ?? '',
          String(sale.quantity),
          plainAmount(saleTotal(sale)),
          plainAmount(sale.amountPaid),
        ]),
        align: ['left', 'left', 'left', 'right', 'right', 'right'],
        widths: [2.2, 3.6, 3, 1.2, 2.6, 2.6],
      }),
      listing(`Achats (${purchases.length})`, {
        head: ['Date', 'Nature', 'Quantité', 'Fournisseur', 'Total'],
        rows: purchases.map((purchase) => [
          shortDate(purchase.date),
          purchase.nature,
          `${purchase.quantity} ${purchase.unit}`,
          purchase.supplier ?? '',
          plainAmount(purchase.totalPrice),
        ]),
        align: ['left', 'left', 'right', 'left', 'right'],
        widths: [2.2, 3.4, 2, 3, 2.6],
      }),
      listing(`Charges (${charges.length})`, {
        head: ['Date', 'Nature', 'Récurrente', 'Montant'],
        rows: charges.map((charge) => [shortDate(charge.date), charge.nature, charge.recurring ? 'Oui' : 'Non', plainAmount(charge.amount)]),
        align: ['left', 'left', 'left', 'right'],
        widths: [2.2, 4.4, 1.6, 2.8],
      }),
      listing(`Produits (${products.length})`, {
        head: ['Produit', 'Variante', 'Prix habituel', 'Coût de revient', 'Marge unitaire'],
        rows: products.map((product) => [
          product.name,
          product.variant ?? '',
          plainAmount(product.usualPrice),
          plainAmount(product.unitCost),
          plainAmount(product.usualPrice - product.unitCost),
        ]),
        align: ['left', 'left', 'right', 'right', 'right'],
        widths: [3, 2.4, 2.2, 2.2, 2.2],
      }),
    ],
  };
}

export interface HistoryExportInput {
  period: string;
  transactions: Transaction[];
  categoryName: (categoryId?: string) => string;
}

export function historyDocument(input: HistoryExportInput, generatedOn: string): PdfDocument {
  const rows = [...input.transactions].sort((a, b) => (a.date === b.date ? b.time.localeCompare(a.time) : b.date.localeCompare(a.date)));
  const sumOf = (list: Transaction[]) => ({
    income: list.filter((t) => t.type === 'entree').reduce((sum, t) => sum + t.amount, 0),
    expenses: list.filter((t) => t.type === 'depense').reduce((sum, t) => sum + t.amount, 0),
  });
  const { income, expenses } = sumOf(rows);
  // Plusieurs espaces : un total par espace, pour que les sorties d'investissement ne se lisent pas comme des dépenses du quotidien.
  const present = SPACES.filter((space) => rows.some((t) => operationSpaceOf(t.space) === space.id));
  const spaceLines = present.length > 1
    ? present.map((space) => {
        const part = sumOf(rows.filter((t) => operationSpaceOf(t.space) === space.id));
        return `${space.label} : ${space.inLabel} ${plainAmount(part.income)} · ${space.outLabel} ${plainAmount(part.expenses)} · solde ${plainAmount(part.income - part.expenses)}`;
      })
    : [];
  return {
    title: 'Historique des mouvements',
    subtitle: `${input.period} · édité le ${generatedOn}`,
    sections: [
      {
        heading: 'Totaux de la liste',
        lines: [`Entrées : ${plainAmount(income)}`, `Dépenses : ${plainAmount(expenses)}`, `Solde : ${plainAmount(income - expenses)}`, ...spaceLines],
      },
      listing(`Mouvements (${rows.length})`, {
        head: ['Date', 'Motif', 'Catégorie', 'Type', 'Montant'],
        rows: rows.map((t) => [
          shortDate(t.date),
          t.motif,
          operationSpaceOf(t.space) === 'personnel'
            ? input.categoryName(t.categoryId)
            : `${spaceInfo(operationSpaceOf(t.space)).label} · ${input.categoryName(t.categoryId)}`,
          t.type === 'entree' ? 'Entrée' : 'Dépense',
          `${t.type === 'entree' ? '+' : '-'} ${formatGNF(t.amount)}`,
        ]),
        align: ['left', 'left', 'left', 'left', 'right'],
        widths: [2.2, 4, 3, 2, 3],
      }),
    ],
  };
}

export interface InvoiceInput {
  number: string;
  name: string;
  client?: string;
  issuer?: string;
  date: string;
  amount: number;
  paymentMode?: string;
}

// Numéro de facture lisible et stable : FAC-AAAAMMJJ-XXXXXX (début de l'identifiant de l'opération).
export function invoiceNumber(date: string, transactionId: string): string {
  return `FAC-${date.replace(/-/g, '')}-${transactionId.replace(/-/g, '').slice(0, 6).toUpperCase()}`;
}

export function invoiceDocument(input: InvoiceInput): PdfDocument {
  return {
    title: `Facture ${input.number}`,
    subtitle: `Date : ${shortDate(input.date)}`,
    sections: [
      { heading: 'Émetteur', lines: [input.issuer?.trim() || 'Émetteur non renseigné'] },
      { heading: 'Client', lines: [input.client?.trim() || 'Client non renseigné'] },
      {
        heading: 'Détail',
        table: {
          head: ['Désignation', 'Quantité', 'Prix unitaire', 'Montant'],
          rows: [[input.name.trim() || 'Prestation', '1', plainAmount(input.amount), plainAmount(input.amount)]],
          align: ['left', 'right', 'right', 'right'],
          widths: [4.4, 1.2, 2.2, 2.2],
        },
      },
      {
        lines: [`Total à payer : ${plainAmount(input.amount)}`, `Mode de paiement : ${input.paymentMode ?? 'non précisé'}`],
      },
    ],
  };
}

// Analyse du mois : résumé, indicateurs, postes, budgets, prévisions et conseils. Les chiffres viennent du rapport du serveur.
export function analysisDocument(report: AnalysisReport, generatedOn: string): PdfDocument {
  const { descriptive: d, predictive: p } = report;
  const signed = (value: number) => (value > 0 ? `+${value}` : String(value));
  const indicators: string[][] = [
    ['Entrées', plainAmount(d.incomes)],
    ['Dépenses', plainAmount(d.expenses)],
    ['Solde', plainAmount(d.balance)],
    ['Taux d’épargne', d.savingsRate === null ? 'non calculable' : `${d.savingsRate} %`],
    ['Dépenses par rapport au mois précédent', d.expenseChange === null ? 'non calculable' : `${signed(d.expenseChange)} %`],
  ];
  const forecast = p.closed
    ? [`Mois clos : ${plainAmount(p.projectedExpenses)} de dépenses.`]
    : [
        `Au rythme actuel (jour ${p.daysElapsed} sur ${p.daysInMonth}) : ${plainAmount(p.projectedExpenses)} de dépenses, solde prévu ${plainAmount(p.projectedBalance)}.`,
      ];
  if (p.trend) {
    forecast.push(
      `Mois suivant, selon la tendance des ${p.trend.months} derniers mois : ${plainAmount(p.trend.nextExpenses)} de dépenses (tendance ${TREND_LABEL[p.trend.direction]}).`,
    );
  }
  forecast.push(`Fiabilité de la projection : ${RELIABILITY_LABEL[p.reliability]}. Projection indicative, pas une promesse.`);
  const advice = report.prescriptive.map(
    (item, index) => `${index + 1}. ${item.fact} Économie estimée : ${plainAmount(item.saving)} par mois. ${item.action}`,
  );

  return {
    title: `Analyse du mois : ${report.monthLabel}`,
    subtitle: `${report.source === 'ia' ? 'Résumé rédigé par l’IA à partir des calculs' : 'Calculs sur les totaux du mois'} · édité le ${generatedOn}`,
    sections: [
      { heading: 'Résumé', lines: [report.summary, ...report.highlights] },
      {
        heading: 'Ce qui s’est passé',
        table: { head: ['Indicateur', 'Valeur'], rows: indicators, align: ['left', 'right'], widths: [3, 2] },
      },
      d.topCategories.length > 0
        ? {
            heading: 'Postes principaux',
            table: {
              head: ['Poste', 'Montant', 'Part'],
              rows: d.topCategories.map((c) => [c.name, plainAmount(c.amount), c.share === null ? '' : `${c.share} %`]),
              align: ['left', 'right', 'right'],
              widths: [4, 2.4, 1.4],
            },
          }
        : { heading: 'Postes principaux', lines: ['Aucune dépense ce mois-ci.'] },
      ...(d.budgets.length > 0
        ? [
            {
              heading: 'Budgets',
              table: {
                head: ['Budget', 'Prévu', 'Dépensé', 'Situation'],
                rows: d.budgets.map((b) => [
                  b.name,
                  plainAmount(b.budget),
                  plainAmount(b.spent),
                  b.over > 0 ? `Dépassé de ${plainAmount(b.over)}` : b.percent === null ? '' : `${b.percent} % utilisé`,
                ]),
                align: ['left', 'right', 'right', 'left'] as ('left' | 'right')[],
                widths: [3, 2, 2, 3],
              },
            },
          ]
        : []),
      { heading: 'Ce qui est prévu', lines: forecast },
      {
        heading: `Conseils (${report.prescriptive.length})`,
        lines: advice.length > 0 ? advice : ['Rien à corriger : les repères sont respectés ce mois-ci.'],
      },
    ],
  };
}
