import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { db } from '../../db';
import { placeCard, type Box, type Placement } from './placement';

// Visite guidée : une carte à la fois, posée à côté de l'élément présenté, sans jamais le recouvrir.
// Continuer : étape suivante. Passer : arrêt, la visite peut être revue dans les réglages. Ne plus afficher : arrêt définitif
// de la visite automatique. La visite démarre une seule fois, à l'accueil, tant qu'elle n'est ni terminée ni masquée.

export interface TourStep {
  /** Page où se trouve la cible (chemin de l'adresse, sans paramètre). */
  path: string;
  /** Valeur de l'attribut data-tour de la cible. */
  target: string;
  title: string;
  text: string;
}

export const TOUR_STEPS: readonly TourStep[] = [
  {
    path: '/',
    target: 'space-pager',
    title: 'Vos espaces',
    text: 'Glissez l’accueil pour passer de Personnel à Investissement, Épargne ou Dette. Chaque espace a ses catégories et ses motifs.',
  },
  {
    path: '/',
    target: 'new-entry',
    title: 'Ajouter une opération',
    text: 'Le bouton + enregistre une dépense ou une entrée dans l’espace affiché. La feuille permet de changer d’espace.',
  },
  {
    path: '/',
    target: 'analysis',
    title: 'Demander une analyse',
    text: 'Constats, prévisions et conseils sur vos mouvements. Lisez-les à voix haute, téléchargez-les en PDF ou envoyez-les par email.',
  },
  {
    path: '/historique',
    target: 'history-export',
    title: 'Historique et exports',
    text: 'Tous vos mouvements, filtrables. La liste se télécharge en PDF ou s’envoie par email. « Facture » crée une facture pour une ligne.',
  },
  {
    path: '/',
    target: 'tab-mashia',
    title: 'Mashia',
    text: 'Le projet Mashia a son propre espace : ventes, achats, charges et prélèvements, avec ses graphiques et ses exports.',
  },
  {
    path: '/',
    target: 'assistant',
    title: 'Bébé Klyde',
    text: 'Dictez ou écrivez une opération, demandez une analyse, copiez ou écoutez la conversation.',
  },
  {
    path: '/reglages',
    target: 'settings-title',
    title: 'Réglages',
    text: 'Budget, alertes, comptes et déconnexion en bas de page. Vous pouvez revoir cette visite depuis ici.',
  },
];

const WAIT_MS = 1500;
const START_DELAY_MS = 700;

/** Relance la visite : elle reprend à l'accueil à la prochaine ouverture. */
export async function relaunchTour(): Promise<void> {
  await db.profile.update('me', { tourDone: false, tourHidden: false });
}

function tabbarReserve(): number {
  const bar = document.querySelector<HTMLElement>('.tabbar');
  return (bar?.getBoundingClientRect().height ?? 64) + 12;
}

function measureTarget(name: string): Box | null {
  const element = document.querySelector<HTMLElement>(`[data-tour="${name}"]`);
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
}

export function GuidedTour() {
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const [index, setIndex] = useState<number | null>(null);
  const [target, setTarget] = useState<Box | null>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const step = index === null ? undefined : TOUR_STEPS[index];

  // Démarrage automatique, une seule fois, à l'accueil sans paramètre.
  useEffect(() => {
    if (!profile || index !== null || profile.tourDone || profile.tourHidden) return;
    if (pathname !== '/' || search !== '') return;
    const timer = window.setTimeout(() => setIndex(0), START_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [profile, index, pathname, search]);

  const finish = useCallback((hidden: boolean) => {
    setIndex(null);
    setTarget(null);
    setPlacement(null);
    void db.profile.update('me', hidden ? { tourDone: true, tourHidden: true } : { tourDone: true });
  }, []);

  const next = useCallback(() => {
    if (index === null) return;
    if (index >= TOUR_STEPS.length - 1) {
      finish(false);
      return;
    }
    setTarget(null);
    setIndex(index + 1);
    navigate(TOUR_STEPS[index + 1].path);
  }, [index, finish, navigate]);

  // Étape courante : sa page doit être affichée, puis sa cible mesurée. Cible absente après un délai : étape passée.
  useEffect(() => {
    if (index === null || !step) return;
    if (pathname !== step.path) {
      setTarget(null);
      return;
    }
    let frame = 0;
    const started = performance.now();
    const seek = () => {
      const found = measureTarget(step.target);
      if (found) {
        // La cible passe sous le haut de l'écran (marge de défilement CSS) : la carte peut alors se poser dessous.
        document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`)?.scrollIntoView({ block: 'start' });
        setTarget(measureTarget(step.target));
        return;
      }
      if (performance.now() - started > WAIT_MS) {
        next();
        return;
      }
      frame = window.requestAnimationFrame(seek);
    };
    seek();
    return () => window.cancelAnimationFrame(frame);
  }, [index, pathname, step, next]);

  // Suit la cible quand la page défile ou que la fenêtre change de taille.
  useEffect(() => {
    if (index === null || !step) return;
    const update = () => setTarget(measureTarget(step.target));
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, { capture: true, passive: true });
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, { capture: true });
    };
  }, [index, step]);

  // Carte mesurée après affichage (avant la peinture), puis posée à côté de la cible.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!target || !card) {
      setPlacement(null);
      return;
    }
    const size = card.getBoundingClientRect();
    setPlacement(
      placeCard({
        target,
        card: { width: size.width, height: size.height },
        viewport: { width: window.innerWidth, height: window.innerHeight },
        reserveBottom: tabbarReserve(),
        maxWidth: 340,
      }),
    );
  }, [target, index]);

  // Le bouton principal reçoit le focus quand la carte apparaît (pas à chaque défilement).
  const visible = placement !== null;
  useEffect(() => {
    if (index !== null && visible) primaryRef.current?.focus({ preventScroll: true });
  }, [index, visible]);

  useEffect(() => {
    if (index === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') finish(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, finish]);

  if (index === null || !step) return null;
  const last = index === TOUR_STEPS.length - 1;
  const cardStyle = placement
    ? { top: placement.top, left: placement.left, width: placement.width }
    : { top: 0, left: 0, visibility: 'hidden' as const };

  return (
    <>
      {target && (
        <div
          aria-hidden="true"
          className="tour-spot"
          style={{ top: target.top - 6, left: target.left - 6, width: target.width + 12, height: target.height + 12 }}
        />
      )}
      <section
        ref={cardRef}
        className="tour-card"
        role="dialog"
        aria-modal="false"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        style={cardStyle}
      >
        <p className="muted small">
          Visite · étape {index + 1} sur {TOUR_STEPS.length}
        </p>
        <h2 id="tour-title" className="tour-title">
          {step.title}
        </h2>
        <p id="tour-text" className="tour-text">
          {step.text}
        </p>
        <div className="tour-actions">
          <button ref={primaryRef} type="button" className="btn-primary" onClick={next}>
            {last ? 'Terminer' : 'Continuer'}
          </button>
          {/* Sur une seule ligne : la carte reste assez basse pour ne jamais couvrir la cible sur un téléphone de 360 px. */}
          <div className="tour-secondary">
            <button type="button" className="btn-secondary" onClick={() => finish(false)}>
              Passer
            </button>
            <button type="button" className="link-button" onClick={() => finish(true)}>
              Ne plus afficher
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
