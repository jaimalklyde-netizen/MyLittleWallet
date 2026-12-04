import { describe, expect, it } from 'vitest';
import { formatGNF } from '../../format';
import { CATEGORIES, tx } from '../../test/fixtures';
import { EXAMPLES, respond, type EngineContext, type Pending } from './engine';

const TODAY = '2026-12-02';
const IDLE: Pending = { kind: 'idle' };

function context(overrides: Partial<EngineContext> = {}): EngineContext {
  return {
    today: TODAY,
    time: '12:00',
    categories: CATEGORIES,
    transactions: [],
    lexicon: [],
    typicalAmounts: {},
    autoSave: false,
    ...overrides,
  };
}

describe('ajout par phrase', () => {
  it('résume la dépense et demande la validation, sans rien enregistrer', () => {
    const out = respond('ajoute une dépense de vingt-cinq mille pour le riz', IDLE, context());
    expect(out.reply).toBe(`C'est bien ça, ma chérie ? 🤔 ${formatGNF(25000)}, riz, Nourriture. Dis « oui » pour enregistrer 💛, ou « modifie » pour corriger ✏️`);
    expect(out.options).toEqual(['Oui', 'Modifier']);
    expect(out.action).toBeUndefined();
    expect(out.pending.kind).toBe('validate');
  });

  it('enregistre après « oui »', () => {
    const first = respond('ajoute une dépense de vingt-cinq mille pour le riz', IDLE, context());
    const out = respond('oui', first.pending, context());
    expect(out.action).toEqual({
      type: 'save',
      entry: {
        type: 'depense',
        amount: 25000,
        motif: 'riz',
        label: 'riz',
        date: TODAY,
        categoryId: 'cat-nourriture',
        space: 'personnel',
      },
    });
    expect(out.pending.kind).toBe('idle');
  });

  it('sur « non », ouvre le formulaire pré-rempli, sans enregistrer', () => {
    const first = respond('25 000 pour le riz', IDLE, context());
    const out = respond('non', first.pending, context());
    expect(out.action?.type).toBe('prefill');
    expect(out.pending.kind).toBe('idle');
  });

  it('enregistre directement quand le réglage est activé', () => {
    const out = respond('25 000 pour le riz', IDLE, context({ autoSave: true }));
    expect(out.action?.type).toBe('save');
    expect(out.pending.kind).toBe('idle');
  });

  it('reconnaît une entrée avec le libellé de la catégorie quand le motif manque', () => {
    const out = respond("j'ai reçu cinq cent mille de salaire", IDLE, context());
    expect(out.reply).toBe(`C'est bien ça, ma chérie ? 🤔 Entrée : ${formatGNF(500000)}, salaire, Salaire. Dis « oui » pour enregistrer 💛, ou « modifie » pour corriger ✏️`);
  });
});

describe('montants incomplets ou petits', () => {
  it('demande le montant quand il manque', () => {
    const first = respond("j'ai payé pour le riz", IDLE, context());
    expect(first.reply).toBe('Quel est le montant, ma chérie ? 💰');
    expect(first.pending.kind).toBe('amount');
    const second = respond('25 000', first.pending, context());
    expect(second.pending.kind).toBe('validate');
    expect(second.reply).toContain(`${formatGNF(25000)}, riz, Nourriture.`);
  });

  it('pose une question pour « dix » seul, sans enregistrer', () => {
    const out = respond('dix', IDLE, context());
    expect(out.action).toBeUndefined();
    expect(out.pending.kind).toBe('small');
    expect(out.options).toEqual([formatGNF(10000), formatGNF(10), 'Annuler']);
  });

  it('ne répète pas la catégorie quand le motif est vide', () => {
    const asked = respond('dix', IDLE, context());
    const chosen = respond(formatGNF(10000), asked.pending, context());
    expect(chosen.reply).toContain(formatGNF(10000));
    expect(chosen.reply).toContain('Dis « oui »');
  });

  it('valide le montant choisi dans la question', () => {
    const asked = respond('dix', IDLE, context());
    const chosen = respond(formatGNF(10000), asked.pending, context());
    expect(chosen.pending.kind).toBe('validate');
    expect(chosen.reply).toContain(formatGNF(10000));
    expect(chosen.action).toBeUndefined();
  });
});

describe('doublon', () => {
  it('demande confirmation si une dépense identique existe à la même minute', () => {
    const existing = tx({ type: 'depense', amount: 25000, motif: 'riz', date: TODAY, time: '12:00', categoryId: 'cat-nourriture' });
    const out = respond('25 000 pour le riz', IDLE, context({ transactions: [existing] }));
    expect(out.pending.kind).toBe('duplicate');
    expect(out.action).toBeUndefined();
    const confirmed = respond('oui', out.pending, context({ transactions: [existing] }));
    expect(confirmed.action?.type).toBe('save');
  });

  it('ne signale pas de doublon à une autre minute', () => {
    const existing = tx({ type: 'depense', amount: 25000, motif: 'riz', date: TODAY, time: '11:59' });
    const out = respond('25 000 pour le riz', IDLE, context({ transactions: [existing] }));
    expect(out.pending.kind).toBe('validate');
  });
});

describe('phrase incomprise', () => {
  it('propose des formulations d’exemple et n’enregistre rien', () => {
    const out = respond('bonjour tout le monde', IDLE, context());
    expect(out.options).toEqual(EXAMPLES);
    expect(out.options).toHaveLength(EXAMPLES.length);
    expect(out.action).toBeUndefined();
  });
});

describe('questions sur les dépenses', () => {
  it('répond avec les totaux du jour, sans rien créer', () => {
    const transactions = [
      tx({ type: 'depense', amount: 10000, motif: 'a', date: TODAY }),
      tx({ type: 'depense', amount: 5000, motif: 'b', date: TODAY }),
      tx({ type: 'entree', amount: 20000, motif: 'c', date: TODAY }),
    ];
    const out = respond("combien ai-je dépensé aujourd'hui ?", IDLE, context({ transactions }));
    expect(out.action).toBeUndefined();
    expect(out.reply).toBe(
      `📊 Aujourd’hui : dépenses ${formatGNF(15000)}, entrées ${formatGNF(20000)}, solde ${formatGNF(5000)}.`,
    );
  });

  it('ignore les transactions supprimées', () => {
    const transactions = [tx({ type: 'depense', amount: 10000, motif: 'a', date: TODAY, deletedAt: TODAY })];
    const out = respond('solde du jour', IDLE, context({ transactions }));
    expect(out.reply).toContain(`dépenses ${formatGNF(0)}`);
  });
});

describe('navigation et suppression', () => {
  it('ouvre un écran', () => {
    const out = respond("ouvre l'historique", IDLE, context());
    expect(out.action).toEqual({ type: 'navigate', route: '/historique' });
  });

  it('demande confirmation avant de supprimer la dernière dépense', () => {
    const older = tx({ type: 'depense', amount: 5000, motif: 'pain', date: '2026-12-01' });
    const last = tx({ type: 'depense', amount: 25000, motif: 'riz', date: TODAY });
    const asked = respond('supprime la dernière dépense', IDLE, context({ transactions: [older, last] }));
    expect(asked.action).toBeUndefined();
    expect(asked.pending).toEqual({ kind: 'delete', transactionId: last.id });
    const done = respond('oui', asked.pending, context({ transactions: [older, last] }));
    expect(done.action).toEqual({ type: 'delete', transactionId: last.id });
  });

  it('ne supprime rien sans réponse « oui »', () => {
    const last = tx({ type: 'depense', amount: 25000, motif: 'riz', date: TODAY });
    const asked = respond('supprime la dernière dépense', IDLE, context({ transactions: [last] }));
    const refused = respond('non', asked.pending, context({ transactions: [last] }));
    expect(refused.action).toBeUndefined();
  });

  it('signale qu’il n’y a aucune dépense à supprimer', () => {
    const out = respond('supprime la dernière dépense', IDLE, context());
    expect(out.reply).toBe("Il n'y a aucune dépense à supprimer, ma chérie. 🤷");
    expect(out.action).toBeUndefined();
  });
});
