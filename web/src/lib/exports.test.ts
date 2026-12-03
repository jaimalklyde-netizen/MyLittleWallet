import { describe, expect, it } from 'vitest';
import type { MashiaSale } from '../db';
import { formatGNF } from '../format';
import { ANALYSIS_REPORT, tx } from '../test/fixtures';
import { analysisDocument, historyDocument, invoiceDocument, invoiceNumber, mashiaDocument, shortDate } from './exports';
import { rangeFor, summarize } from './mashia';
import { buildPdf, type PdfSection } from './pdf';
import { spaceInfo } from './spaces';

const sale = (id: string, date: string, deletedAt?: string): MashiaSale => ({
  id,
  date,
  productId: 'prod-1',
  productName: 'Savon karité',
  quantity: 2,
  unitPrice: 1000,
  unitCost: 400,
  amountPaid: 2000,
  createdAt: date,
  updatedAt: date,
  deletedAt,
});

const sectionNamed = (sections: PdfSection[], prefix: string) => sections.find((s) => s.heading?.startsWith(prefix));

describe('formats de date et numéro de facture', () => {
  it('écrit les dates en jour/mois/année, sans ambiguïté', () => {
    expect(shortDate('2026-12-02')).toBe('02/12/2026');
  });

  it('donne un numéro stable à partir de la date et de l’identifiant de l’opération', () => {
    expect(invoiceNumber('2026-12-02', 'a1b2c3d4-0000-4000-8000-000000000000')).toBe('FAC-20261202-A1B2C3');
  });
});

describe('liste Mashia', () => {
  it('ne liste que les ventes de la période, hors suppressions', () => {
    const range = rangeFor('mois', '2026-12-03');
    const sales = [sale('s1', '2026-12-02'), sale('s2', '2026-11-30'), sale('s3', '2026-12-02', '2026-12-03T10:00:00.000Z')];
    const doc = mashiaDocument(
      { period: 'Ce mois', range, summary: summarize(sales, [], range), sales, purchases: [], charges: [], products: [] },
      '03/12/2026',
    );

    const salesSection = sectionNamed(doc.sections, 'Ventes');
    expect(salesSection?.heading).toBe('Ventes (1)');
    expect(salesSection?.table?.rows).toHaveLength(1);
    expect(salesSection?.table?.rows[0][0]).toBe('02/12/2026');
  });

  it('indique clairement quand une liste est vide', () => {
    const range = rangeFor('mois', '2026-12-03');
    const doc = mashiaDocument(
      { period: 'Ce mois', range, summary: summarize([], [], range), sales: [], purchases: [], charges: [], products: [] },
      '03/12/2026',
    );
    expect(sectionNamed(doc.sections, 'Achats')?.lines).toEqual(['Aucune ligne sur cette période.']);
    expect(buildPdf(doc).length).toBeGreaterThan(500);
  });
});

describe('historique', () => {
  it('calcule les totaux de la liste reçue (le filtrage est fait par l’écran)', () => {
    const transactions = [
      tx({ type: 'entree', amount: 5000, motif: 'vente', date: '2026-12-02' }),
      tx({ type: 'depense', amount: 2000, motif: 'taxi', date: '2026-12-02' }),
    ];
    const doc = historyDocument({ period: 'Ce mois', transactions, categoryName: () => 'Transport' }, '03/12/2026');

    const totals = sectionNamed(doc.sections, 'Totaux');
    expect(totals?.lines).toContain(`Solde : ${formatGNF(3000)}`);
    expect(sectionNamed(doc.sections, 'Mouvements')?.table?.rows).toHaveLength(2);
  });
});

describe('facture', () => {
  it('produit un PDF avec le numéro, le client optionnel et le montant', () => {
    const doc = invoiceDocument({
      number: 'FAC-20261202-A1B2C3',
      name: 'Savons karité',
      client: '',
      issuer: 'Awa',
      date: '2026-12-02',
      amount: 25_000,
      paymentMode: 'Espèces',
    });
    expect(doc.title).toBe('Facture FAC-20261202-A1B2C3');
    expect(sectionNamed(doc.sections, 'Client')?.lines).toEqual(['Client non renseigné']);
    expect(sectionNamed(doc.sections, 'Détail')?.table?.rows[0][0]).toBe('Savons karité');
    expect(new TextDecoder('latin1').decode(buildPdf(doc)).startsWith('%PDF-1.4')).toBe(true);
  });
});

// Montant tel qu'il apparaît dans les PDF : le signe « − » devient « - ».
const plain = (amount: number) => formatGNF(amount).replace('−', '-');

describe('historique multi-espaces', () => {
  it('donne un total par espace et préfixe la catégorie des autres espaces', () => {
    const transactions = [
      tx({ type: 'entree', amount: 5000, motif: 'salaire', date: '2026-12-02' }),
      tx({ type: 'depense', amount: 2000, motif: 'taxi', date: '2026-12-02' }),
      tx({ type: 'depense', amount: 30000, motif: 'achat action', date: '2026-12-03', space: 'investissement' }),
    ];
    const doc = historyDocument({ period: 'Ce mois', transactions, categoryName: () => 'Transport' }, '03/12/2026');

    const personal = spaceInfo('personnel');
    const invest = spaceInfo('investissement');
    const totals = sectionNamed(doc.sections, 'Totaux')?.lines ?? [];
    expect(totals).toContain(`${personal.label} : ${personal.inLabel} ${plain(5000)} · ${personal.outLabel} ${plain(2000)} · solde ${plain(3000)}`);
    expect(totals).toContain(`${invest.label} : ${invest.inLabel} ${plain(0)} · ${invest.outLabel} ${plain(30000)} · solde ${plain(-30000)}`);

    const rows = sectionNamed(doc.sections, 'Mouvements')?.table?.rows ?? [];
    expect(rows.find((row) => row[1] === 'achat action')?.[2]).toBe(`${invest.label} · Transport`);
    expect(rows.find((row) => row[1] === 'taxi')?.[2]).toBe('Transport');
  });

  it('n’ajoute aucun total par espace quand un seul espace est présent', () => {
    const doc = historyDocument(
      { period: 'Ce mois', transactions: [tx({ type: 'depense', amount: 2000, motif: 'taxi', date: '2026-12-02' })], categoryName: () => 'Transport' },
      '03/12/2026',
    );
    expect(sectionNamed(doc.sections, 'Totaux')?.lines).toHaveLength(3);
  });
});

describe('analyse du mois', () => {
  it('produit un PDF avec le résumé, les prévisions et les conseils chiffrés', () => {
    const doc = analysisDocument(ANALYSIS_REPORT, '03/12/2026');
    expect(doc.title).toBe('Analyse du mois : décembre 2026');
    expect(doc.subtitle).toContain('Calculs sur les totaux du mois');
    expect(sectionNamed(doc.sections, 'Résumé')?.lines?.[0]).toBe(ANALYSIS_REPORT.summary);
    expect(sectionNamed(doc.sections, 'Conseils')?.lines?.[0]).toContain(`Économie estimée : ${formatGNF(50_000)} par mois.`);
    expect(sectionNamed(doc.sections, 'Ce qui est prévu')?.lines?.join(' ')).toContain('Fiabilité de la projection : moyenne');
    expect(sectionNamed(doc.sections, 'Budgets')?.table?.rows[0][3]).toBe(`Dépassé de ${plain(50_000)}`);
    expect(new TextDecoder('latin1').decode(buildPdf(doc)).startsWith('%PDF-1.4')).toBe(true);
  });

  it('indique quand il n’y a rien à corriger', () => {
    const doc = analysisDocument({ ...ANALYSIS_REPORT, prescriptive: [] }, '03/12/2026');
    expect(sectionNamed(doc.sections, 'Conseils')?.lines).toEqual(['Rien à corriger : les repères sont respectés ce mois-ci.']);
  });
});
