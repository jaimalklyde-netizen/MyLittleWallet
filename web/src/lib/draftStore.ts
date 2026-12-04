// Brouillon transmis de l'assistant au formulaire de saisie : ce que l'assistant a compris, à corriger avant enregistrement.
// Un seul brouillon à la fois. L'application ouvre la feuille sur l'événement DRAFT_EVENT ; le formulaire le lit au montage.

import type { Entry } from './assistant/engine';

export const DRAFT_EVENT = 'mlw:open-draft';

let draft: Entry | null = null;

export function setPendingDraft(entry: Entry): void {
  draft = entry;
  window.dispatchEvent(new Event(DRAFT_EVENT));
}

export function peekPendingDraft(): Entry | null {
  return draft;
}

export function clearPendingDraft(): void {
  draft = null;
}
