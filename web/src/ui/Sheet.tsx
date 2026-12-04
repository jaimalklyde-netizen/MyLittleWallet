import { useEffect, useId, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

// Feuille du bas : un <dialog> modal natif. Le navigateur gère le focus (entrée dans la feuille, retour au
// déclencheur à la fermeture), rend la page inerte et ferme sur Échap ou le geste retour. Un appui hors de la
// feuille la ferme aussi ; il est mesuré par position, car le fond n'est pas une cible d'événement fiable partout.
export function Sheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const element = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  // Fermeture déjà signalée au parent (par l'état ou par un appui extérieur) : l'événement close qui suit est ignoré.
  const closeReported = useRef(false);
  const pressedOutside = useRef(false);

  useEffect(() => {
    const dialog = element.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // Le navigateur donne le focus à la première puce (contour bleu, choix déjà actif) : on le pose sur le titre.
      titleRef.current?.focus({ preventScroll: true });
    } else if (!open && dialog.open) {
      closeReported.current = true;
      dialog.close();
    }
  }, [open]);

  // Échap ou geste retour : l'état du parent suit la fermeture.
  function handleClose() {
    if (closeReported.current) {
      closeReported.current = false;
      return;
    }
    onClose();
  }

  function isOutside(event: ReactPointerEvent<HTMLDialogElement>): boolean {
    const box = event.currentTarget.getBoundingClientRect();
    return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
  }

  return (
    <dialog
      ref={element}
      className="sheet"
      aria-labelledby={titleId}
      onClose={handleClose}
      onPointerDown={(event) => {
        pressedOutside.current = isOutside(event);
      }}
      onPointerUp={(event) => {
        const outside = pressedOutside.current && isOutside(event);
        pressedOutside.current = false;
        const dialog = element.current;
        if (outside && dialog?.open) {
          // Signalée tout de suite, sans attendre l'événement close (différé) : le parent ne reste pas ouvert.
          closeReported.current = true;
          dialog.close();
          onClose();
        }
      }}
    >
      {open && (
        <>
          <div className="sheet-handle" aria-hidden="true" />
          <h2 ref={titleRef} id={titleId} className="sheet-title" tabIndex={-1}>
            {title}
          </h2>
          {/* Seul ce bloc défile : l'en-tête et un éventuel pied de formulaire restent en place. */}
          <div className="sheet-content">{children}</div>
        </>
      )}
    </dialog>
  );
}
