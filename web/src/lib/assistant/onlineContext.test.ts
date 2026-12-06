import { describe, expect, it } from 'vitest';
import type { AssistantMessage, Category, Transaction } from '../../db';
import { tx } from '../../test/fixtures';
import { assistantFacts, CONTEXT_CHARS, onlineHistory } from './onlineContext';

function message(role: AssistantMessage['role'], text: string): AssistantMessage {
  return { conversation: 'c1', role, text, createdAt: '2026-12-01T10:00:00.000Z' };
}

const categories: Category[] = [
  { id: 'a', name: 'Nourriture', kind: 'depense', active: true },
  { id: 'b', name: 'Ancienne', kind: 'depense', active: false },
  { id: 'c', name: 'Salaire', kind: 'entree', active: true },
];

const base = { categories, budgets: [], finance: {}, modes: [], today: '2026-12-06' };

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

describe('assistantFacts', () => {
  it('donne les totaux du mois, sans suppressions ni autres mois', () => {
    const transactions: Transaction[] = [
      tx({ type: 'depense', amount: 25_000, motif: 'riz', date: '2026-12-02', categoryId: 'a' }),
      tx({ type: 'depense', amount: 5_000, motif: 'x', date: '2026-12-03', deletedAt: 'x' }),
      tx({ type: 'depense', amount: 9_000, motif: 'y', date: '2026-11-30' }),
      tx({ type: 'entree', amount: 300_000, motif: 'salaire', date: '2026-12-01', space: 'personnel' }),
    ];
    const text = assistantFacts({ ...base, transactions });
    expect(text).toContain('Ce mois (2026-12) : entrées 300000 GNF, dépenses 25000 GNF, solde 275000 GNF.');
    expect(text).toContain('Nourriture 25000 GNF');
    expect(text).not.toContain('Ancienne');
  });

  it('signale un budget atteint à 80 % et les objectifs', () => {
    const transactions = [tx({ type: 'depense', amount: 45_000, motif: 'riz', date: '2026-12-02', categoryId: 'a' })];
    const text = assistantFacts({
      ...base,
      transactions,
      budgets: [{ id: 'b1', categoryId: 'a', amount: 50_000 } as never],
      finance: { goals: [{ id: 'g', name: 'Voyage', target: 100_000, by: '2027-06-01' }] },
    });
    expect(text).toContain('Nourriture 45000 GNF sur un budget de 50000 GNF (90 %)');
    expect(text).toContain('Budgets à 80 % ou plus ce mois : Nourriture');
    expect(text).toContain('Voyage');
  });

  it('reste sous la limite du serveur', () => {
    const many: Category[] = Array.from({ length: 300 }, (_, i) => ({ id: `x${i}`, name: `Catégorie ${i}`, kind: 'depense', active: true }));
    const transactions = many.map((c, i) => tx({ type: 'depense', amount: 1000 + i, motif: c.name, date: '2026-12-02', categoryId: c.id }));
    expect(assistantFacts({ ...base, categories: many, transactions }).length).toBeLessThanOrEqual(CONTEXT_CHARS);
    expect(CONTEXT_CHARS).toBe(4000);
  });
});
