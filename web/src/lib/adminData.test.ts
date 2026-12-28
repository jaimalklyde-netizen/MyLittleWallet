import { describe, expect, it } from 'vitest';
import type { AccountData } from './admin';
import { buildSections, filterItems, formatValue, spaceTotals } from './adminData';

const stamp = '2026-12-20T09:00:00.000Z';
const move = (id: string, extra: Record<string, unknown>) => ({ id, type: 'depense', amount: 25000, motif: 'riz', categoryId: 'cat-nourriture', date: '2026-12-20', time: '09:00', space: 'personnel', createdAt: stamp, updatedAt: stamp, ...extra });
const data: AccountData = {
  transactions: [move('a', {}), move('b', { type: 'entree', amount: 100000, motif: 'Salaire', date: '2026-12-21' }), move('c', { deletedAt: stamp, amount: 7 }), move('d', { type: 'transfert', amount: 9 })],
  budgets: [{ id: 'global', amount: 1 }, { id: 'ancien', amount: 2 }],
  mashia: [{ kind: 'sale', row: { id: 's', productName: 'Savon', quantity: 3, unitPrice: 5000, date: '2026-12-20', inconnu: 'gardé' } }],
  records: [
    { store: 'budget', id: 'global', updatedAt: stamp, deletedAt: null, payload: { amount: 500000 } },
    { store: 'assistantMessage', id: 'm', updatedAt: stamp, deletedAt: null, payload: { role: 'user', text: 'Bonjour', createdAt: stamp } },
    { store: 'futur', id: 'x', updatedAt: stamp, deletedAt: null, payload: { champ: 1 } },
  ],
  profile: { updatedAt: stamp, payload: { firstName: 'Awa', categories: [{ id: 'cat-nourriture', name: 'Nourriture', kind: 'depense', active: true }] } },
};
const section = (id: string) => buildSections(data).find((item) => item.id === id)?.items ?? [];

describe('rubriques d’un compte', () => {
  it('montre chaque mouvement, du plus récent au plus ancien, supprimés compris', () => {
    const items = section('mouvements');
    expect(items).toHaveLength(4);
    expect(items[0].title).toBe('Salaire');
    expect(items[0].tone).toBe('in');
    expect(items.find((item) => item.id === 'a')?.sub).toContain('Nourriture');
    expect(items.find((item) => item.id === 'c')?.deleted).toBe(true);
  });

  it('ne perd aucune ligne ni aucun champ, même inconnus', () => {
    const shown = buildSections(data).filter((item) => !['reglages', 'categories'].includes(item.id)).reduce((sum, item) => sum + item.items.length, 0);
    // Le budget « global » existe sous deux formes : une seule est affichée.
    expect(shown).toBe(data.transactions.length + data.mashia.length + data.records.length + data.budgets.length - 1);
    expect(section('mashia')[0].fields).toContainEqual(['inconnu', 'gardé']);
    expect(section('autres')[0].title).toBe('x');
  });

  it('calcule le total d’une vente et prend le budget le plus récent', () => {
    expect(section('mashia')[0].value?.replace(/\s/g, ' ')).toBe('15 000 GNF');
    expect(section('budgets')[0].value?.replace(/\s/g, ' ')).toBe('500 000 GNF');
  });

  it('nomme un budget de catégorie supprimé, sans montant inventé', () => {
    const deleted = { store: 'budget', id: 'cat:cat-nourriture', updatedAt: stamp, deletedAt: stamp, payload: {} };
    const item = buildSections({ ...data, records: [deleted] }).find((entry) => entry.id === 'budgets')?.items[0];
    expect(item).toMatchObject({ title: 'Nourriture', deleted: true, value: undefined });
  });

  it('accepte un compte vide', () => {
    expect(buildSections({ transactions: [], budgets: [], mashia: [], records: [], profile: null }).every((item) => item.items.length === 0)).toBe(true);
  });
});

it('totalise par espace sans les suppressions ni les transferts', () => {
  expect(spaceTotals(data.transactions)).toEqual([{ space: 'personnel', label: 'Personnel', incomes: 100000, expenses: 25000 }]);
});

it('cherche sans accents, et les montants sans espaces', () => {
  const items = section('mouvements');
  expect(filterItems(items, 'SALAIRE')).toHaveLength(1);
  expect(filterItems(items, '25000').map((item) => item.id)).toContain('a');
  expect(filterItems(items, 'zzz')).toEqual([]);
  expect(filterItems(items, '  ')).toHaveLength(4);
});

it('affiche les valeurs composées en entier', () => {
  expect(formatValue('active', false)).toBe('Non');
  expect(formatValue('paymentModes', ['Espèces', 'MTN'])).toBe('Espèces, MTN');
  expect(formatValue('finance', { goals: [{ name: 'Moto' }] })).toContain('Moto');
});
