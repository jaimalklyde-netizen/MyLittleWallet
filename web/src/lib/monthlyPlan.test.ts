import { describe, expect, it } from 'vitest';
import type { MashiaCharge, MashiaPurchase } from '../db';
import { CATEGORIES, tx } from '../test/fixtures';
import { MAX_RATE, MIN_RATE, monthlyPlan } from './monthlyPlan';

const food = CATEGORIES.find((c) => c.name === 'Nourriture')?.id ?? 'cat-food';
const transport = CATEGORIES.find((c) => c.name === 'Transport')?.id ?? 'cat-transport';

function spend(id: string, amount: number, date: string, categoryId?: string) {
  return tx({ id, type: 'depense', amount, motif: 'achat', date, categoryId, space: 'personnel' });
}

const NOW = '2026-01-01T00:00:00.000Z';

function charge(overrides: Partial<MashiaCharge> & Pick<MashiaCharge, 'nature' | 'amount' | 'date'>): MashiaCharge {
  return { id: crypto.randomUUID(), recurring: false, createdAt: NOW, updatedAt: NOW, ...overrides };
}

function purchase(overrides: Partial<MashiaPurchase> & Pick<MashiaPurchase, 'nature' | 'totalPrice' | 'date'>): MashiaPurchase {
  return { id: crypto.randomUUID(), quantity: 1, unit: 'carton', createdAt: NOW, updatedAt: NOW, ...overrides };
}

describe('monthlyPlan', () => {
  it('ne propose rien sans sortie le mois précédent', () => {
    expect(monthlyPlan({ transactions: [spend('a', 5000, '2026-12-03', food)], categories: CATEGORIES }, '2026-12')).toBeUndefined();
  });

  it('fixe chaque taux variable entre 10 % et 50 % et calcule les objectifs en entiers', () => {
    const transactions = [
      spend('a', 300_000, '2026-11-05', food),
      spend('b', 100_000, '2026-11-09', transport),
      spend('c', 50_000, '2026-12-02', food),
    ];
    const plan = monthlyPlan({ transactions, categories: CATEGORIES }, '2026-12');
    expect(plan).toBeDefined();
    if (!plan) return;
    expect(plan.baselineMonth).toBe('2026-11');
    expect(plan.baselineTotal).toBe(400_000);
    expect(plan.spentTotal).toBe(50_000);
    for (const line of plan.lines) {
      expect(line.fixed).toBe(false);
      expect(line.rate).toBeGreaterThanOrEqual(MIN_RATE);
      expect(line.rate).toBeLessThanOrEqual(MAX_RATE);
      expect(Number.isInteger(line.target)).toBe(true);
      expect(line.saving).toBe(line.baseline - line.target);
    }
    // Le poste le plus lourd (Nourriture, 75 %) vise la plus forte baisse.
    expect(plan.lines[0].name).toBe('Nourriture');
    expect(plan.lines[0].rate).toBeGreaterThan(plan.lines[1].rate);
    expect(plan.reductionPercent).toBeGreaterThanOrEqual(10);
    expect(plan.reductionPercent).toBeLessThanOrEqual(50);
    expect(plan.savingTotal).toBe(plan.baselineTotal - plan.targetTotal);
  });

  it('ignore les dépenses supprimées et les entrées personnelles', () => {
    const transactions = [
      spend('a', 100_000, '2026-11-05', food),
      { ...spend('b', 900_000, '2026-11-06', food), deletedAt: '2026-11-07T00:00:00.000Z' },
      tx({ id: 'c', type: 'entree', amount: 500_000, motif: 'salaire', date: '2026-11-01', space: 'personnel' }),
    ];
    const plan = monthlyPlan({ transactions, categories: CATEGORIES }, '2026-12');
    expect(plan?.baselineTotal).toBe(100_000);
  });

  it("inclut les achats d'investissement comme postes variables", () => {
    const transactions = [
      spend('a', 100_000, '2026-11-05', food),
      tx({ id: 'd', type: 'depense', amount: 300_000, motif: 'actions', date: '2026-11-08', space: 'investissement' }),
    ];
    const plan = monthlyPlan({ transactions, categories: CATEGORIES }, '2026-12');
    expect(plan?.baselineTotal).toBe(400_000);
    const invest = plan?.lines.find((line) => line.key.startsWith('investissement|'));
    expect(invest?.name.startsWith('Investissement · ')).toBe(true);
    expect(invest?.fixed).toBe(false);
  });

  it('maintient les remboursements de dette au niveau du mois précédent', () => {
    const transactions = [
      tx({ id: 'e', type: 'depense', amount: 200_000, motif: 'mensualite', date: '2026-11-10', space: 'dette' }),
      spend('a', 100_000, '2026-11-05', food),
    ];
    const plan = monthlyPlan({ transactions, categories: CATEGORIES }, '2026-12');
    const debt = plan?.lines.find((line) => line.key.startsWith('dette|'));
    expect(debt?.fixed).toBe(true);
    expect(debt?.rate).toBe(0);
    expect(debt?.target).toBe(200_000);
    // Le remboursement compte dans le total de référence, mais il n'est pas économisé.
    expect(plan?.baselineTotal).toBe(300_000);
    expect(plan?.savingTotal).toBe(plan?.lines.find((line) => !line.fixed)?.saving);
  });

  it("n'inclut pas l'épargne : ni versement, ni retrait", () => {
    const transactions = [
      spend('a', 100_000, '2026-11-05', food),
      tx({ id: 'f', type: 'entree', amount: 500_000, motif: 'versement', date: '2026-11-03', space: 'epargne' }),
      tx({ id: 'g', type: 'depense', amount: 400_000, motif: 'retrait', date: '2026-11-04', space: 'epargne' }),
    ];
    const plan = monthlyPlan({ transactions, categories: CATEGORIES }, '2026-12');
    expect(plan?.baselineTotal).toBe(100_000);
  });

  it('ajoute les charges et achats Mashia ; une charge récurrente reste fixe', () => {
    const plan = monthlyPlan(
      {
        transactions: [spend('a', 100_000, '2026-11-05', food)],
        categories: CATEGORIES,
        charges: [
          charge({ nature: 'Loyer', amount: 150_000, date: '2026-11-01', recurring: true }),
          charge({ nature: 'Électricité', amount: 50_000, date: '2026-11-12' }),
        ],
        purchases: [purchase({ nature: 'Parfum rose', totalPrice: 200_000, date: '2026-11-20' })],
      },
      '2026-12',
    );
    expect(plan?.baselineTotal).toBe(500_000);
    const rent = plan?.lines.find((line) => line.name === 'Mashia · Loyer');
    expect(rent?.fixed).toBe(true);
    expect(rent?.target).toBe(150_000);
    const power = plan?.lines.find((line) => line.name === 'Mashia · Électricité');
    expect(power?.fixed).toBe(false);
    expect(plan?.lines.some((line) => line.name === 'Mashia · Achats : Parfum rose')).toBe(true);
  });

  it('ignore les charges et achats Mashia supprimés', () => {
    const plan = monthlyPlan(
      {
        transactions: [spend('a', 100_000, '2026-11-05', food)],
        categories: CATEGORIES,
        charges: [charge({ nature: 'Transport', amount: 90_000, date: '2026-11-02', deletedAt: NOW })],
        purchases: [purchase({ nature: 'Carton', totalPrice: 70_000, date: '2026-11-03', deletedAt: NOW })],
      },
      '2026-12',
    );
    expect(plan?.baselineTotal).toBe(100_000);
  });
});
