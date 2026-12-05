import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Sheet } from './Sheet';

// Le navigateur ferme le <dialog> lui-même sur Échap : on reproduit cette fermeture par close().
function dialogElement(): HTMLDialogElement {
  const dialog = document.querySelector('dialog');
  if (!dialog) throw new Error('aucun <dialog> rendu');
  return dialog;
}

describe('Sheet', () => {
  // Pas de globals Vitest dans ce projet : le nettoyage automatique de Testing Library n'est pas actif.
  afterEach(() => {
    cleanup();
  });

  it('ouvre un dialogue modal nommé par son titre', () => {
    render(
      <Sheet open title="Nouvelle saisie" onClose={() => {}}>
        <p>contenu</p>
      </Sheet>,
    );
    expect(dialogElement().open).toBe(true);
    expect(screen.getByRole('dialog', { name: 'Nouvelle saisie' })).toBeTruthy();
    expect(screen.getByText('contenu')).toBeTruthy();
  });

  it('signale la fermeture native (Échap) à onClose, une seule fois', async () => {
    const onClose = vi.fn();
    render(
      <Sheet open title="T" onClose={onClose}>
        <p>x</p>
      </Sheet>,
    );
    dialogElement().close();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("ne signale pas une fermeture demandée par l'état du parent", async () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Sheet open title="T" onClose={onClose}>
        <p>x</p>
      </Sheet>,
    );
    rerender(
      <Sheet open={false} title="T" onClose={onClose}>
        <p>x</p>
      </Sheet>,
    );
    // La feuille se referme après son animation de sortie (voir CLOSE_MS).
    await waitFor(() => expect(dialogElement().open).toBe(false));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('garde son contenu affiché pendant la fermeture, même si le parent le retire', async () => {
    const { rerender } = render(
      <Sheet open title="T" onClose={() => {}}>
        <p>contenu visible</p>
      </Sheet>,
    );
    rerender(
      <Sheet open={false} title="T" onClose={() => {}}>
        {null}
      </Sheet>,
    );
    expect(screen.getByText('contenu visible')).toBeTruthy();
    await waitFor(() => expect(dialogElement().open).toBe(false));
  });

  it('se rouvre après une fermeture native restée sans effet sur le parent', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Sheet open title="T" onClose={onClose}>
        <p>x</p>
      </Sheet>,
    );
    dialogElement().close();
    rerender(
      <Sheet open={false} title="T" onClose={onClose}>
        <p>x</p>
      </Sheet>,
    );
    rerender(
      <Sheet open title="T" onClose={onClose}>
        <p>x</p>
      </Sheet>,
    );
    expect(dialogElement().open).toBe(true);
  });

  it('se ferme sur un appui hors de la feuille, pas sur un appui à l’intérieur', async () => {
    const onClose = vi.fn();
    render(
      <Sheet open title="T" onClose={onClose}>
        <p>x</p>
      </Sheet>,
    );
    const dialog = dialogElement();
    fireEvent.pointerDown(dialog, { clientX: 0, clientY: 0 });
    fireEvent.pointerUp(dialog, { clientX: 0, clientY: 0 });
    expect(dialog.open).toBe(true);
    fireEvent.pointerDown(dialog, { clientX: 0, clientY: -5 });
    fireEvent.pointerUp(dialog, { clientX: 0, clientY: -5 });
    expect(dialog.open).toBe(false);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});
