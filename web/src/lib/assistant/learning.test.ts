import { describe, expect, it } from 'vitest';
import { CATEGORIES } from '../../test/fixtures';
import { comprehensionReport, type ChatTurn } from './comprehension';
import { respond, type EngineContext, type Pending } from './engine';
import { parseUtterance } from './parse';

const IDLE: Pending = { kind: 'idle' };

function context(overrides: Partial<EngineContext> = {}): EngineContext {
  return { today: '2026-12-02', time: '12:00', categories: CATEGORIES, transactions: [], lexicon: [], typicalAmounts: {}, term: 'ma chérie', ...overrides };
}

describe('apprentissage des corrections', () => {
  it('retient le sens quand l’utilisateur corrige « dépense » en « entrée »', () => {
    const first = respond('ajoute 25 000 cadeau', IDLE, context());
    expect(first.pending.kind).toBe('validate');
    const corrected = respond("non, c'est une entrée", first.pending, context());
    expect(corrected.learn).toEqual({ key: 'cadeau', sense: 'entree' });
    expect(corrected.pending.kind).toBe('validate');
    expect(corrected.reply).toContain('Entrée');
  });

  it('applique le sens appris à la phrase suivante sans verbe de sens', () => {
    const learned = { cadeau: 'entree' as const };
    const out = respond('25 000 cadeau', IDLE, context({ learnedSenses: learned }));
    expect(out.pending.kind === 'validate' && out.pending.draft.type).toBe('entree');
  });

  it('ne remplace pas un sens dit dans la phrase', () => {
    const learned = { cadeau: 'entree' as const };
    const out = respond('dépense 25 000 cadeau', IDLE, context({ learnedSenses: learned }));
    expect(out.pending.kind === 'validate' && out.pending.draft.type).toBe('depense');
  });

  it('corrige le montant sur « non, 50 000 » sans rien enregistrer', () => {
    const first = respond('ajoute 25 000 riz', IDLE, context());
    const corrected = respond('non, 50 000', first.pending, context());
    expect(corrected.action).toBeUndefined();
    expect(corrected.pending.kind === 'validate' && corrected.pending.draft.amount).toBe(50000);
    expect(corrected.learn).toBeUndefined();
  });

  it('marque la correction dans le score de compréhension', () => {
    const turns: ChatTurn[] = [
      { role: 'user', text: 'ajoute 25 000 cadeau', createdAt: '2026-12-02T10:00:00.000Z' },
      { role: 'assistant', text: "C'est bien ça ? 🤔 25 000 GNF, cadeau.", createdAt: '2026-12-02T10:00:01.000Z' },
      { role: 'user', text: "non, c'est une entrée", createdAt: '2026-12-02T10:00:02.000Z' },
      { role: 'assistant', text: "C'est bien ça ? 🤔 Entrée : 25 000 GNF, cadeau.", createdAt: '2026-12-02T10:00:03.000Z' },
    ];
    const report = comprehensionReport(turns);
    expect(report.misses.map((miss) => miss.kind)).toEqual(['corrected']);
    expect(report.advice.some((line) => line.includes('dis seulement la correction'))).toBe(true);
  });

  it('marque une phrase sans verbe de sens comme non explicite', () => {
    expect(parseUtterance('25 000 cadeau')).toMatchObject({ kind: 'add', explicit: false });
  });
});

describe('apprentissage de l’espace et de la catégorie', () => {
  const transport = CATEGORIES.find((c) => c.name === 'Transport')?.id;

  it('retient la catégorie quand l’utilisateur corrige « non, c’est transport »', () => {
    const first = respond('ajoute 25 000 taxi', IDLE, context());
    const corrected = respond('non, c’est transport', first.pending, context());
    expect(corrected.learn?.categoryId).toBe(transport);
    expect(corrected.learn?.key).toBe('taxi');
    expect(corrected.pending.kind === 'validate' && corrected.pending.draft.categoryId).toBe(transport);
    const saved = respond('confirmer', corrected.pending, context());
    expect(saved.action?.type === 'save' && saved.action.entry.categoryId).toBe(transport);
  });

  it('retient l’espace et le sens quand l’utilisateur corrige « non, c’est pour l’épargne »', () => {
    const first = respond('ajoute 25 000 cadeau', IDLE, context());
    const corrected = respond("non, c'est pour l'épargne", first.pending, context());
    expect(corrected.learn).toEqual({ key: 'cadeau', space: { space: 'epargne', sense: 'entree' } });
    expect(corrected.pending.kind === 'validate' && corrected.pending.draft.space).toBe('epargne');
  });

  it('applique l’espace appris à la phrase suivante, sans écraser un sens dit dans la phrase', () => {
    const learnedSpaces = { cadeau: { space: 'epargne' as const, sense: 'entree' as const } };
    const plain = respond('25 000 cadeau', IDLE, context({ learnedSpaces }));
    expect(plain.pending.kind === 'validate' && plain.pending.draft.space).toBe('epargne');
    expect(plain.pending.kind === 'validate' && plain.pending.draft.type).toBe('entree');
    const explicit = respond('dépense 25 000 cadeau', IDLE, context({ learnedSpaces }));
    expect(explicit.pending.kind === 'validate' && explicit.pending.draft.type).toBe('depense');
  });

  it('ne retient rien quand la correction ne change ni espace ni catégorie', () => {
    const first = respond('ajoute 25 000 riz', IDLE, context());
    const corrected = respond('non, 50 000', first.pending, context());
    expect(corrected.learn).toBeUndefined();
  });

  it('compte la correction d’espace dans le score de compréhension', () => {
    const turns: ChatTurn[] = [
      { role: 'user', text: 'ajoute 25 000 cadeau', createdAt: '2026-12-02T10:00:00.000Z' },
      { role: 'assistant', text: "C'est bien ça ? 🤔 25 000 GNF, cadeau.", createdAt: '2026-12-02T10:00:01.000Z' },
      { role: 'user', text: "non, c'est pour l'épargne", createdAt: '2026-12-02T10:00:02.000Z' },
      { role: 'assistant', text: "C'est bien ça ? 🤔 Épargne : 25 000 GNF, cadeau.", createdAt: '2026-12-02T10:00:03.000Z' },
    ];
    expect(comprehensionReport(turns).misses.map((miss) => miss.kind)).toEqual(['corrected']);
  });
});
