import { describe, expect, it } from 'vitest';
import { formatGNF } from '../../format';
import { CATEGORIES } from '../../test/fixtures';
import { respond, type EngineContext, type Pending } from './engine';
import { nicknameRequest, parseUtterance } from './parse';

const IDLE: Pending = { kind: 'idle' };

function context(overrides: Partial<EngineContext> = {}): EngineContext {
  return {
    today: '2026-12-02',
    time: '12:00',
    categories: CATEGORIES,
    transactions: [],
    lexicon: [],
    typicalAmounts: {},
    term: 'ma chérie',
    ...overrides,
  };
}

describe('surnom demandé', () => {
  it('lit le surnom après « appelle-moi »', () => {
    expect(nicknameRequest('appelle-moi Bébé')).toBe('Bébé');
    expect(nicknameRequest("tu peux m'appeler mon chaton ?")).toBe('mon chaton');
    expect(nicknameRequest('appelle moi comme Titi.')).toBe('Titi');
  });

  it('ne lit rien quand la phrase ne demande pas de surnom', () => {
    expect(nicknameRequest('ajoute 25 000 riz')).toBeUndefined();
  });

  it('demande le surnom quand il manque, puis le retient', () => {
    const asked = respond('appelle-moi', IDLE, context());
    expect(asked.pending.kind).toBe('nickname');
    const set = respond('love', asked.pending, context());
    expect(set.action).toEqual({ type: 'set-nickname', name: 'love' });
    expect(set.pending.kind).toBe('idle');
  });

  it('confirme tout de suite quand le surnom est donné', () => {
    const out = respond('appelle-moi mon amour', IDLE, context());
    expect(out.action).toEqual({ type: 'set-nickname', name: 'mon amour' });
    expect(out.reply).toContain('mon amour');
  });
});

describe('arrêter', () => {
  it('reconnaît « arrête » sans montant et coupe la lecture', () => {
    expect(parseUtterance('arrête').kind).toBe('stop');
    const out = respond('arrête', IDLE, context());
    expect(out.action).toEqual({ type: 'stop' });
  });

  it('ne confond pas « arrête » avec une saisie qui contient un montant', () => {
    expect(parseUtterance('arrête 25 000 riz').kind).toBe('add');
  });
});

describe('devises étrangères', () => {
  it('convertit « $1000 » avant de proposer la saisie, et le dit', () => {
    const out = respond("j'ai investi $1000 dans des actions", IDLE, context());
    expect(out.reply.startsWith('💱 1 000 USD ≈ 8 600 000 GNF')).toBe(true);
    expect(out.pending.kind).toBe('validate');
    expect(out.reply).toContain(formatGNF(8_600_000));
  });

  it('répond seulement par le calcul quand on demande une conversion', () => {
    const out = respond('combien fait 1000 dollars en GNF', IDLE, context());
    expect(out.reply).toContain('8 600 000 GNF');
    expect(out.pending.kind).toBe('idle');
    expect(out.action).toBeUndefined();
  });
});
