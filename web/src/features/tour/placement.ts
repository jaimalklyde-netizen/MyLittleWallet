// Placement de la carte de la visite guidée. Fonction pure : elle choisit où poser la carte pour qu'elle ne
// recouvre jamais la cible, reste dans la fenêtre et laisse la barre de navigation visible.

export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface Placement {
  top: number;
  left: number;
  width: number;
  side: 'below' | 'above' | 'bottom' | 'top';
}

export interface PlaceInput {
  target: Box;
  card: { width: number; height: number };
  viewport: { width: number; height: number };
  /** Hauteur réservée en bas (barre de navigation et marge). */
  reserveBottom: number;
  margin?: number;
  gap?: number;
  topInset?: number;
  /** Largeur souhaitée de la carte, réduite si la fenêtre est étroite. */
  maxWidth?: number;
}

export function overlaps(a: Box, b: Box): boolean {
  return a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function placeCard(input: PlaceInput): Placement {
  const { target, card, viewport } = input;
  const margin = input.margin ?? 12;
  const gap = input.gap ?? 12;
  const topInset = input.topInset ?? 8;
  const width = Math.min(input.maxWidth ?? 340, viewport.width - 2 * margin);
  // Centrée sur la cible, dans la fenêtre.
  const left = clamp(target.left + target.width / 2 - width / 2, margin, viewport.width - width - margin);
  const bottomLimit = viewport.height - input.reserveBottom;

  const belowTop = target.top + target.height + gap;
  if (belowTop + card.height <= bottomLimit) return { top: belowTop, left, width, side: 'below' };

  const aboveTop = target.top - gap - card.height;
  if (aboveTop >= topInset) return { top: aboveTop, left, width, side: 'above' };

  const bottomTop = Math.max(topInset, bottomLimit - card.height);
  const atBottom: Box = { top: bottomTop, left, width, height: card.height };
  if (!overlaps(atBottom, target)) return { top: bottomTop, left, width, side: 'bottom' };

  // Aucune place libre (cible plus haute que la fenêtre utile) : la carte passe en haut de la fenêtre.
  return { top: topInset, left, width, side: 'top' };
}
