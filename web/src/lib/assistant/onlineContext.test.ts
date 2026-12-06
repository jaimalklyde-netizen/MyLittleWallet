import { describe, expect, it } from 'vitest';
import type { AssistantMessage, Category, Transaction } from '../../db';
import { onlineContext, onlineHistory } from './onlineContext';

function message(role: AssistantMessage['role'], text: string): AssistantMessage {
  return { conversation: 'c1', role, text, createdAt: '2026-12-01T10:00:00.000Z' };
}

function tx(overrides: Partial<Transaction>): Transaction {
  return {
    id: 't',
    type: 'depense',
    amount: 1000,
    motif: 'riz',
    date: '2026-12-02',
    time: '10:00',
    space: 'personnel',
    createdAt: '',
    updatedAt: '',
    syncStatus: 'pending',
    ...overrides,
  } as Transaction;
}

const categories: Category[] = [
  { id: 'a', name: 'Nourriture', kind: 'depense', active: true },
  { id: 'b', name: 'Ancienne', kind: 'depense', active: false },
  { id: 'c', name: 'Salaire', kind: 'entree', active: true },
];

describe('onlineHistory', () => {
  it('garde les six derniers échanges, dans l’ordre, sans le texte vide', () => {
    const messages = [
      message('user', 'un'),
      message('assistant', 'deux'),
      message('user', '   '),
      ...Array.from({ length: 6 }, (_, i) => message(i % 2 ? 'assistant' : 'user', `m${i}`)),
    ];
    const history = onlineHistory(messages);
    expect(history).toHaveLength(6);
    expect(history[0].text).toBe('m0');
    expect(history[5].text).toBe('m5');
  });

  it('tronque chaque texte à 400 caractères', () => {
    const [turn] = onlineHistory([message('user', 'x'.repeat(900))]);
    expect(turn.text).toHaveLength(400);
  });
});

describe('onlineContext', () => {
  it('additionne les entrées et dépenses du mois, sans les suppressions ni les autres mois', () => {
    const text = onlineContext(
      [
        tx({ amount: 25000 }),
        tx({ amount: 5000, deletedAt: '2026-12-03T00:00:00.000Z' }),
        tx({ amount: 9000, date: '2026-11-30' }),
        tx({ type: 'entree', amount: 300000, motif: 'salaire' }),
        tx({ type: 'transfert', amount: 70000 }),
      ],
      categories,
      '2026-12-06',
    );
    expect(text).toContain('Ce mois (2026-12)');
    expect(text).toContain('entrées 300000 GNF');
    expect(text).toContain('dépenses 25000 GNF');
    expect(text).toContain('Nourriture');
    expect(text).not.toContain('Ancienne');
    expect(text).not.toContain('Salaire');
  });

  it('reste sous 1200 caractères', () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ id: `x${i}`, name: `Catégorie ${i}`, kind: 'depense' as const, active: true }));
    expect(onlineContext([], many, '2026-12-06').length).toBeLessThanOrEqual(1200);
  });
});
