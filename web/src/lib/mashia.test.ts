import { describe, expect, it } from 'vitest';
import type { MashiaCharge, MashiaSale } from '../db';
import { clientRanking, productRanking, rangeFor, revenueByWeek, saleReceivable, summarize, weekStartOf } from './mashia';

function sale(overrides: Partial<MashiaSale> & Pick<MashiaSale, 'quantity' | 'unitPrice' | 'unitCost'>): MashiaSale {
  return {
    id: crypto.randomUUID(),
    date: '2026-12-02',
    productId: 'p-savon',
    productName: 'Savon karité',
    amountPaid: overrides.quantity * overrides.unitPrice,
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
    ...overrides,
  };
}

function charge(overrides: Partial<MashiaCharge> & Pick<MashiaCharge, 'nature' | 'amount'>): MashiaCharge {
  return {
    id: crypto.randomUUID(),
    date: '2026-12-02',
    recurring: false,
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
    ...overrides,
  };
}

const MONTH = rangeFor('mois', '2026-12-02');

describe('calculs Mashia (cahier, section 12)', () => {
  it('reproduit le contrôle du cahier : 10 savons à 5 000, coût 2 000', () => {
    const sales = [sale({ quantity: 10, unitPrice: 5000, unitCost: 2000 })];
    const s = summarize(sales, [], MONTH);
    expect(s.revenue).toBe(50000);
    expect(s.costOfSales).toBe(20000);
    expect(s.grossMargin).toBe(30000);
    expect(s.marginRate).toBe(60);
  });

  it('calcule le bénéfice net et le seuil de rentabilité', () => {
    const sales = [sale({ quantity: 10, unitPrice: 5000, unitCost: 2000 })];
    const s = summarize(sales, [charge({ nature: 'électricité', amount: 9000 })], MONTH);
    expect(s.charges).toBe(9000);
    expect(s.netProfit).toBe(21000);
    // charges ÷ (marge brute ÷ CA) = 9 000 ÷ 0,6
    expect(s.breakEven).toBe(15000);
  });

  it('ne calcule pas le taux ni le seuil sans chiffre d’affaires', () => {
    const s = summarize([], [charge({ nature: 'transport', amount: 4000 })], MONTH);
    expect(s.marginRate).toBeNull();
    expect(s.breakEven).toBeNull();
    expect(s.netProfit).toBe(-4000);
  });

  it('ne calcule pas le seuil quand la marge brute est nulle', () => {
    const sales = [sale({ quantity: 2, unitPrice: 5000, unitCost: 5000 })];
    const s = summarize(sales, [charge({ nature: 'transport', amount: 4000 })], MONTH);
    expect(s.grossMargin).toBe(0);
    expect(s.breakEven).toBeNull();
  });

  it('compte la créance d’une vente à crédit, et rien pour une vente payée', () => {
    expect(saleReceivable({ quantity: 2, unitPrice: 5000, amountPaid: 4000 })).toBe(6000);
    expect(saleReceivable({ quantity: 2, unitPrice: 5000, amountPaid: 10000 })).toBe(0);
    const s = summarize([sale({ quantity: 2, unitPrice: 5000, unitCost: 2000, amountPaid: 4000 })], [], MONTH);
    expect(s.receivables).toBe(6000);
  });

  it('exclut les ventes supprimées et les ventes hors période', () => {
    const sales = [
      sale({ quantity: 1, unitPrice: 5000, unitCost: 2000 }),
      sale({ quantity: 1, unitPrice: 9000, unitCost: 2000, deletedAt: '2026-12-03T00:00:00.000Z' }),
      sale({ quantity: 1, unitPrice: 7000, unitCost: 2000, date: '2026-11-30' }),
    ];
    expect(summarize(sales, [], MONTH).revenue).toBe(5000);
  });

  it('garde le coût figé de la vente, même si le produit a changé ensuite', () => {
    const sales = [sale({ quantity: 1, unitPrice: 5000, unitCost: 2000 })];
    const product = { unitCost: 3500 };
    expect(summarize(sales, [], MONTH).costOfSales).toBe(2000);
    expect(product.unitCost).toBe(3500);
  });
});

describe('périodes et classements', () => {
  it('trouve le lundi de la semaine, y compris un dimanche', () => {
    expect(weekStartOf('2026-12-03')).toBe('2026-11-30');
    expect(weekStartOf('2026-12-06')).toBe('2026-11-30');
    expect(weekStartOf('2026-12-07')).toBe('2026-12-07');
  });

  it('donne le dernier jour exact du mois, février compris', () => {
    expect(rangeFor('mois', '2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(rangeFor('annee', '2026-02-10')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  });

  it('classe les produits par marge et les clients par CA', () => {
    const sales = [
      sale({ productId: 'a', productName: 'A', quantity: 10, unitPrice: 1000, unitCost: 100, client: 'Mariam' }),
      sale({ productId: 'b', productName: 'B', quantity: 2, unitPrice: 5000, unitCost: 1000, client: 'Mariam' }),
      sale({ productId: 'c', productName: 'C', quantity: 1, unitPrice: 2000, unitCost: 0 }),
    ];
    // Marges : a = 10 000 − 1 000 = 9 000 ; b = 10 000 − 2 000 = 8 000 ; c = 2 000.
    expect(productRanking(sales, MONTH, 'margin').map((r) => r.productId)).toEqual(['a', 'b', 'c']);
    const clients = clientRanking(sales, MONTH);
    expect(clients[0]).toMatchObject({ name: 'Mariam', revenue: 20000 });
    expect(clients[1].name).toBe('Client non précisé');
  });

  it('regroupe le CA par semaine dans l’ordre chronologique, hors période exclu', () => {
    const sales = [
      sale({ quantity: 1, unitPrice: 3000, unitCost: 0, date: '2026-12-03' }),
      sale({ quantity: 1, unitPrice: 2000, unitCost: 0, date: '2026-11-30' }),
      sale({ quantity: 1, unitPrice: 1000, unitCost: 0, date: '2026-12-02' }),
      sale({ quantity: 1, unitPrice: 500, unitCost: 0, date: '2026-12-08' }),
    ];
    expect(revenueByWeek(sales, MONTH)).toEqual([
      { weekStart: '2026-11-30', revenue: 4000 },
      { weekStart: '2026-12-07', revenue: 500 },
    ]);
  });
});
