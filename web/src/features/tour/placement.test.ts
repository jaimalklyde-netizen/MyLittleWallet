import { describe, expect, it } from 'vitest';
import { overlaps, placeCard, type Box } from './placement';

const VIEW = { width: 360, height: 640 };
const CARD = { width: 330, height: 180 };
const RESERVE = 76;

function box(top: number, left: number, width: number, height: number): Box {
  return { top, left, width, height };
}

// La carte ne doit jamais recouvrir la cible, et doit rester dans la fenêtre au-dessus de la barre de navigation.
function expectClear(target: Box, placement: { top: number; left: number; width: number }) {
  const card = box(placement.top, placement.left, placement.width, CARD.height);
  expect(overlaps(card, target)).toBe(false);
  expect(placement.left).toBeGreaterThanOrEqual(0);
  expect(placement.left + placement.width).toBeLessThanOrEqual(VIEW.width);
  expect(placement.top).toBeGreaterThanOrEqual(0);
  expect(placement.top + CARD.height).toBeLessThanOrEqual(VIEW.height - RESERVE + 0.5);
}

describe('placeCard', () => {
  it('pose la carte sous la cible quand la place existe', () => {
    const target = box(200, 20, 320, 48);
    const placement = placeCard({ target, card: CARD, viewport: VIEW, reserveBottom: RESERVE, maxWidth: 330 });
    expect(placement.side).toBe('below');
    expect(placement.top).toBe(200 + 48 + 12);
    expectClear(target, placement);
  });

  it('passe au-dessus quand la cible est au bas de l’écran (barre de navigation, bouton +)', () => {
    const target = box(560, 290, 56, 56);
    const placement = placeCard({ target, card: CARD, viewport: VIEW, reserveBottom: RESERVE, maxWidth: 330 });
    expect(placement.side).toBe('above');
    expect(placement.top + CARD.height).toBeLessThanOrEqual(560 - 12);
    expectClear(target, placement);
  });

  it('se place en bas, au-dessus de la barre, quand la cible occupe le milieu sans laisser de place dessus ni dessous', () => {
    const target = box(150, 20, 320, 230);
    const placement = placeCard({ target, card: CARD, viewport: VIEW, reserveBottom: RESERVE, maxWidth: 330 });
    expect(placement.side).toBe('bottom');
    expectClear(target, placement);
  });

  it('reste dans la fenêtre horizontalement, même pour une cible sur le bord', () => {
    const target = box(120, 0, 40, 40);
    const placement = placeCard({ target, card: CARD, viewport: VIEW, reserveBottom: RESERVE, maxWidth: 330 });
    expect(placement.left).toBe(12);
    expectClear(target, placement);
    const right = placeCard({ target: box(120, 330, 30, 40), card: CARD, viewport: VIEW, reserveBottom: RESERVE, maxWidth: 330 });
    expect(right.left + right.width).toBe(360 - 12);
  });

  it('réduit la largeur de la carte sur un écran étroit (360 px avec marges)', () => {
    const placement = placeCard({ target: box(100, 0, 360, 40), card: CARD, viewport: { width: 360, height: 640 }, reserveBottom: RESERVE, maxWidth: 400 });
    expect(placement.width).toBe(336);
  });

  it('ne recouvre pas l’onglet de la barre de navigation sur un écran de 412 px', () => {
    const target = box(850, 0, 412, 56);
    const placement = placeCard({ target, card: CARD, viewport: { width: 412, height: 915 }, reserveBottom: RESERVE, maxWidth: 340 });
    expect(placement.side).toBe('above');
    const card = box(placement.top, placement.left, placement.width, CARD.height);
    expect(overlaps(card, target)).toBe(false);
  });
});
