import type { Category, Transaction } from '../db';

// Transaction de test : valeurs par défaut sûres, surchargeables.
export function tx(overrides: Partial<Transaction> & Pick<Transaction, 'type' | 'amount' | 'motif' | 'date'>): Transaction {
  return {
    id: crypto.randomUUID(),
    time: '12:00',
    space: 'personnel',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    syncStatus: 'local',
    receiptSent: false,
    ...overrides,
  };
}

export const CATEGORIES: Category[] = [
  { id: 'cat-essence', name: 'Essence', kind: 'depense', active: true },
  { id: 'cat-loyer', name: 'Loyer', kind: 'depense', active: true },
  { id: 'cat-nourriture', name: 'Nourriture', kind: 'depense', active: true },
  { id: 'cat-plaisir', name: 'Plaisir', kind: 'depense', active: true },
  { id: 'cat-transport', name: 'Transport', kind: 'depense', active: true },
  { id: 'cat-autre', name: 'Autre', kind: 'depense', active: true },
  { id: 'cat-salaire', name: 'Salaire', kind: 'entree', active: true },
];
