import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import type { OperationSpace, Transaction } from '../../db';
import { formatGNF } from '../../format';
import { SPACES, spaceBalance } from '../../lib/spaces';

// Délai après le dernier mouvement de défilement : ensuite, la page affichée devient l'espace actif.
const SETTLE_MS = 120;

function scrollBehavior(): ScrollBehavior {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

// Accueil glissant : une page par espace (solde cumulé, entrées et sorties). Glisser le doigt, toucher un onglet
// ou utiliser les flèches du clavier quand le carrousel a le focus. L'espace reste dans l'adresse.
export function SpacePager({
  active,
  transactions,
  onSelect,
}: {
  active: OperationSpace;
  transactions: Transaction[];
  onSelect: (space: OperationSpace) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const settleTimer = useRef<number | undefined>(undefined);
  const index = Math.max(0, SPACES.findIndex((space) => space.id === active));

  // Place la page de l'espace demandé : onglet, adresse, rotation de l'écran.
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const align = () => {
      const target = index * track.clientWidth;
      if (Math.abs(track.scrollLeft - target) > 1) track.scrollTo({ left: target, behavior: scrollBehavior() });
    };
    align();
    window.addEventListener('resize', align);
    return () => window.removeEventListener('resize', align);
  }, [index]);

  useEffect(() => () => window.clearTimeout(settleTimer.current), []);

  function onScroll() {
    window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      const track = trackRef.current;
      if (!track || track.clientWidth === 0) return;
      const shown = Math.min(SPACES.length - 1, Math.max(0, Math.round(track.scrollLeft / track.clientWidth)));
      if (shown !== index) onSelect(SPACES[shown].id);
    }, SETTLE_MS);
  }

  return (
    <section className="space-pager" aria-label="Espaces" data-tour="space-pager">
      <div className="chips chips-scroll" role="group" aria-label="Choisir un espace">
        {SPACES.map((space) => (
          <button key={space.id} type="button" className="chip" aria-pressed={space.id === active} onClick={() => onSelect(space.id)}>
            {space.label}
          </button>
        ))}
        <Link to="/mashia" className="chip">
          Mashia
        </Link>
      </div>

      <div
        ref={trackRef}
        className="space-track"
        role="group"
        aria-roledescription="carrousel"
        aria-label="Glisser pour changer d’espace"
        tabIndex={0}
        onScroll={onScroll}
      >
        {SPACES.map((space, i) => {
          const totals = spaceBalance(transactions, space.id);
          return (
            <article key={space.id} className="space-page" aria-roledescription="diapositive" aria-label={`${space.label}, ${i + 1} sur ${SPACES.length}`}>
              <div className="card hero">
                <p className="muted">{space.description}</p>
                <p className={`big num ${totals.balance < 0 ? 'expense' : ''}`}>{formatGNF(totals.balance)}</p>
                <p className="muted small">Solde cumulé</p>
                <div className="split">
                  <div>
                    <p className="muted">{space.inLabel}</p>
                    <p className="num income">{formatGNF(totals.incomes)}</p>
                  </div>
                  <div>
                    <p className="muted">{space.outLabel}</p>
                    <p className="num expense">{formatGNF(totals.outflows)}</p>
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <div className="space-dots" aria-hidden="true">
        {SPACES.map((space) => (
          <span key={space.id} className={`space-dot${space.id === active ? ' on' : ''}`} />
        ))}
      </div>
    </section>
  );
}
