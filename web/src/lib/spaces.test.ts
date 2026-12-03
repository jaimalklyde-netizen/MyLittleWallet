import { describe, expect, it } from 'vitest';
import type { Category, Transaction } from '../db';
import {
  allOperations,
  categoriesOfSpace,
  motifsFor,
  operationSpaceOf,
  operationsOfSpace,
  spaceBalance,
  spaceParam,
} from './spaces';

function op(overrides: Partial<Transaction>): Transaction {
  return {
    id: overrides.id ?? crypto.randomUUID(),
    type: 'depense',
    amount: 1000,
    motif: 'test',
    date: '2026-12-01',
    time: '10:00',
    space: 'personnel',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    syncStatus: 'synced',
    receiptSent: false,
    ...overrides,
  };
}

function category(overrides: Partial<Category> & Pick<Category, 'id'>): Category {
  return { name: 'Catégorie', kind: 'depense', active: true, ...overrides };
}

describe('soldes des espaces', () => {
  it('compte entrées et sorties de l’espace, sans les supprimés ni les autres espaces', () => {
    const transactions = [
      op({ id: 'a', space: 'investissement', type: 'depense', amount: 100 }),
      op({ id: 'b', space: 'investissement', type: 'entree', amount: 40 }),
      op({ id: 'c', space: 'epargne', type: 'entree', amount: 500 }),
      op({ id: 'd', space: 'investissement', type: 'entree', amount: 60, deletedAt: '2026-12-02T08:00:00.000Z' }),
      op({ id: 'e', space: 'personnel', type: 'depense', amount: 9000 }),
    ];
    expect(spaceBalance(transactions, 'investissement')).toEqual({ incomes: 40, outflows: 100, balance: -60 });
    expect(spaceBalance(transactions, 'epargne')).toEqual({ incomes: 500, outflows: 0, balance: 500 });
    expect(spaceBalance(transactions, 'dette')).toEqual({ incomes: 0, outflows: 0, balance: 0 });
  });
});

describe('adresse et rattachement', () => {
  it('lit l’espace demandé et revient au personnel pour une valeur inconnue', () => {
    expect(spaceParam('dette')).toBe('dette');
    expect(spaceParam('epargne')).toBe('epargne');
    expect(spaceParam('mashia')).toBe('personnel');
    expect(spaceParam('n’importe quoi')).toBe('personnel');
    expect(spaceParam(null)).toBe('personnel');
  });

  it('ramène Mashia et les valeurs absentes au personnel', () => {
    expect(operationSpaceOf('mashia')).toBe('personnel');
    expect(operationSpaceOf(undefined)).toBe('personnel');
    expect(operationSpaceOf('investissement')).toBe('investissement');
  });

  it('sépare les catégories par espace, une catégorie sans espace étant personnelle', () => {
    const categories = [
      category({ id: 'perso' }),
      category({ id: 'inv', space: 'investissement' }),
      category({ id: 'ep', space: 'epargne' }),
    ];
    expect(categoriesOfSpace(categories, 'personnel').map((c) => c.id)).toEqual(['perso']);
    expect(categoriesOfSpace(categories, 'investissement').map((c) => c.id)).toEqual(['inv']);
    expect(categoriesOfSpace(categories, 'dette')).toEqual([]);
  });
});

describe('listes d’opérations', () => {
  it('exclut les supprimés et Mashia de l’historique', () => {
    const list = allOperations([
      op({ id: 'ok', space: 'dette' }),
      op({ id: 'supprime', deletedAt: '2026-12-02T08:00:00.000Z' }),
      op({ id: 'mashia', space: 'mashia' }),
    ]);
    expect(list.map((t) => t.id)).toEqual(['ok']);
  });

  it('range les opérations d’un espace de la plus récente à la plus ancienne', () => {
    const list = operationsOfSpace(
      [
        op({ id: 'vieux', space: 'epargne', date: '2026-11-30', time: '23:59' }),
        op({ id: 'matin', space: 'epargne', date: '2026-12-01', time: '08:00' }),
        op({ id: 'soir', space: 'epargne', date: '2026-12-01', time: '18:00' }),
        op({ id: 'autre', space: 'dette', date: '2026-12-05', time: '09:00' }),
      ],
      'epargne',
    );
    expect(list.map((t) => t.id)).toEqual(['soir', 'matin', 'vieux']);
  });
});

describe('motifs', () => {
  it('prend les motifs de la catégorie enregistrée, sinon ceux des catégories d’espace de départ', () => {
    const saved = [category({ id: 'cat-custom', space: 'dette', motifs: ['Mon motif'] })];
    expect(motifsFor('cat-custom', saved)).toEqual(['Mon motif']);
    expect(motifsFor('cat-dt-interets', [])).toEqual(['Intérêts payés']);
  });

  it('ne propose rien pour une catégorie personnelle ou absente', () => {
    expect(motifsFor(undefined, [])).toEqual([]);
    expect(motifsFor('cat-essence', [category({ id: 'cat-essence' })])).toEqual([]);
  });
});
