import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from './Icon';

// Cartes à faire défiler. Une carte à la fois ; les flèches en bas (gauche, droite) n'apparaissent qu'à partir de deux cartes.
export function Carousel({ label, items }: { label: string; items: ReactNode[] }) {
  const [index, setIndex] = useState(0);
  const count = items.length;

  // Si la liste rétrécit (une alerte résolue, par exemple), on reste sur une carte existante.
  useEffect(() => {
    if (index > count - 1) setIndex(Math.max(0, count - 1));
  }, [count, index]);

  if (count === 0) return null;
  const current = Math.min(index, count - 1);
  const many = count > 1;

  return (
    <section className="carousel" aria-roledescription="carrousel" aria-label={label}>
      <div className="carousel-slide" key={current} role="group" aria-roledescription="diapositive" aria-label={`${current + 1} sur ${count}`}>
        {items[current]}
      </div>
      {many && (
        <div className="carousel-foot">
          <button type="button" className="carousel-arrow" aria-label="Carte précédente" disabled={current === 0} onClick={() => setIndex(current - 1)}>
            <Icon name="back" size={20} />
          </button>
          <span className="carousel-count" aria-live="polite">
            {current + 1} / {count}
          </span>
          <button type="button" className="carousel-arrow" aria-label="Carte suivante" disabled={current === count - 1} onClick={() => setIndex(current + 1)}>
            <Icon name="chevron" size={20} />
          </button>
        </div>
      )}
    </section>
  );
}
