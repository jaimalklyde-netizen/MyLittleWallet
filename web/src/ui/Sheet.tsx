import { useEffect, useId, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

// Feuille modale : un <dialog> natif. Le navigateur gère le focus (entrée dans la feuille, retour au
// déclencheur à la fermeture), rend la page inerte et ferme sur Échap ou le geste retour. Un appui hors de la
// feuille la ferme aussi ; il est mesuré par position, car le fond n'est pas une cible d'événement fiable partout.
// Deux placements : « bottom » (feuille du bas, glissable vers le bas) et « center » (fenêtre centrée, sans glisser).
// À la fermeture, la feuille descend (ou se réduit) avant de disparaître ; son contenu reste affiché pendant ce temps.

const DISMISS_DISTANCE = 96;
const DISMISS_SPEED = 0.6; // px par ms
const SETTLE = 'transform 260ms cubic-bezier(0.2, 0.8, 0.2, 1)';
const CLOSE_MS = 220;

export function Sheet({
  open,
  title,
  onClose,
  placement = 'bottom',
  expandable = false,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  placement?: 'bottom' | 'center';
  // Glisser vers le haut allonge la feuille (jusqu'au plafond de l'écran) au lieu de résister.
  expandable?: boolean;
  children: ReactNode;
}) {
  const element = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  // Fermeture déjà signalée au parent (par l'état ou par un appui extérieur) : l'événement close qui suit est ignoré.
  const closeReported = useRef(false);
  const pressedOutside = useRef(false);
  const closeTimer = useRef<number | undefined>(undefined);
  // Dernier contenu affiché : il reste à l'écran pendant l'animation de fermeture, même si le parent l'a retiré.
  const lastBody = useRef<ReactNode>(null);
  if (open) lastBody.current = children;
  // Geste de glissement en cours : point de départ, dernier point et vitesse.
  const drag = useRef<{ id: number; startY: number; startHeight: number; lastY: number; lastT: number; speed: number; offset: number } | null>(null);
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => {
    const dialog = element.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      // Hauteur remise à celle du contenu à chaque ouverture (un allongement précédent ne reste pas).
      dialog.style.height = '';
      dialog.showModal();
      // Le navigateur donne le focus à la première puce (contour bleu, choix déjà actif) : on le pose sur le titre.
      titleRef.current?.focus({ preventScroll: true });
    } else if (open && dialog.open) {
      // Réouverture pendant la fermeture : on annule la fermeture en cours.
      window.clearTimeout(closeTimer.current);
      dialog.classList.remove('is-closing');
    } else if (!open && dialog.open) {
      const finish = () => {
        closeReported.current = true;
        dialog.close();
        dialog.classList.remove('is-closing');
      };
      if (reducedMotion()) {
        finish();
      } else {
        dialog.classList.add('is-closing');
        closeTimer.current = window.setTimeout(finish, CLOSE_MS);
      }
    }
    return () => window.clearTimeout(closeTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Clavier virtuel : la hauteur utile est celle de la zone visible, pour que la feuille reste au-dessus du clavier.
  useEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    const root = document.documentElement;
    const update = () => {
      root.style.setProperty('--app-vh', `${Math.round(viewport?.height ?? window.innerHeight)}px`);
    };
    update();
    viewport?.addEventListener('resize', update);
    return () => {
      viewport?.removeEventListener('resize', update);
      root.style.removeProperty('--app-vh');
    };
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

  function setOffset(dialog: HTMLDialogElement, offset: number, animated: boolean) {
    dialog.style.transition = animated ? SETTLE : 'none';
    dialog.style.transform = offset === 0 ? '' : `translateY(${offset}px)`;
  }

  function grabStart(event: ReactPointerEvent<HTMLDivElement>) {
    if (placement === 'center') return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      id: event.pointerId,
      startY: event.clientY,
      startHeight: element.current?.offsetHeight ?? 0,
      lastY: event.clientY,
      lastT: event.timeStamp,
      speed: 0,
      offset: 0,
    };
  }

  function grabMove(event: ReactPointerEvent<HTMLDivElement>) {
    const current = drag.current;
    const dialog = element.current;
    if (!current || !dialog || current.id !== event.pointerId) return;
    const raw = event.clientY - current.startY;
    if (expandable && raw < 0) {
      // Vers le haut : la feuille s'allonge, jusqu'au plafond de l'écran (hauteur max de la feuille).
      const ceiling = Math.min(window.innerHeight * 0.92, (window.visualViewport?.height ?? window.innerHeight) - 12);
      dialog.style.height = `${Math.round(Math.min(ceiling, current.startHeight - raw))}px`;
      current.offset = 0;
      current.lastY = event.clientY;
      current.lastT = event.timeStamp;
      setOffset(dialog, 0, false);
      return;
    }
    // Vers le haut, la feuille résiste : elle ne monte pas au-delà de sa place.
    const offset = raw < 0 ? raw * 0.2 : raw;
    const elapsed = Math.max(1, event.timeStamp - current.lastT);
    current.speed = (event.clientY - current.lastY) / elapsed;
    current.lastY = event.clientY;
    current.lastT = event.timeStamp;
    current.offset = offset;
    setOffset(dialog, offset, false);
  }

  function grabEnd(event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) {
    const current = drag.current;
    const dialog = element.current;
    drag.current = null;
    if (!current || !dialog || current.id !== event.pointerId) return;
    const dismiss = !cancelled && (current.offset > DISMISS_DISTANCE || (current.offset > 24 && current.speed > DISMISS_SPEED));
    if (!dismiss) {
      setOffset(dialog, 0, true);
      return;
    }
    // Fermeture : la feuille descend jusqu'en bas, puis le parent est prévenu.
    const reduced = reducedMotion();
    setOffset(dialog, dialog.offsetHeight + 24, !reduced);
    const finish = () => {
      closeReported.current = true;
      dialog.close();
      dialog.style.transform = '';
      dialog.style.transition = '';
      onClose();
    };
    if (reduced) finish();
    else window.setTimeout(finish, 260);
  }

  return (
    <dialog
      ref={element}
      className={placement === 'center' ? 'sheet sheet-center' : 'sheet'}
      aria-labelledby={titleId}
      onClose={handleClose}
      onPointerDown={(event) => {
        pressedOutside.current = isOutside(event);
      }}
      onPointerUp={(event) => {
        const outside = pressedOutside.current && isOutside(event);
        pressedOutside.current = false;
        const dialog = element.current;
        if (outside && dialog?.open && !dialog.classList.contains('is-closing')) {
          // Signalée tout de suite, sans attendre l'événement close (différé) : le parent ne reste pas ouvert.
          closeReported.current = true;
          dialog.close();
          onClose();
        }
      }}
    >
      {(open || lastBody.current !== null) && (
        <>
          <div
            className="sheet-grab"
            onPointerDown={grabStart}
            onPointerMove={grabMove}
            onPointerUp={(event) => grabEnd(event, false)}
            onPointerCancel={(event) => grabEnd(event, true)}
          >
            <div className="sheet-handle" aria-hidden="true" />
            <h2 ref={titleRef} id={titleId} className="sheet-title" tabIndex={-1}>
              {title}
            </h2>
          </div>
          {/* Seul ce bloc défile : l'en-tête et un éventuel pied de formulaire restent en place. */}
          <div className="sheet-content">{open ? children : lastBody.current}</div>
        </>
      )}
    </dialog>
  );
}
