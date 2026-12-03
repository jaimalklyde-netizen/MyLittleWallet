import type { Category, OperationSpace, Transaction } from '../../db';
import { formatDayLabel, formatGNF } from '../../format';
import { categoriesOfSpace, operationsOfSpace, spaceInfo } from '../../lib/spaces';

const SHOWN = 20;

// Détail d'un espace : catégories avec leurs motifs, puis ses mouvements. Toucher un mouvement pour le modifier.
export function SpaceDetail({
  space,
  transactions,
  categories,
  onEdit,
}: {
  space: OperationSpace;
  transactions: Transaction[];
  categories: Category[];
  onEdit: (tx: Transaction) => void;
}) {
  const info = spaceInfo(space);
  const active = categoriesOfSpace(categories, space).filter((category) => category.active);
  const names = new Map(categories.map((category) => [category.id, category.name]));
  const operations = operationsOfSpace(transactions, space);

  return (
    <>
      <section className="card" aria-labelledby="space-categories-title">
        <h2 id="space-categories-title" className="section-title">
          Catégories et motifs
        </h2>
        <p className="muted small">{info.description}</p>
        <ul className="space-categories">
          {active.map((category) => (
            <li key={category.id}>
              <p className="row-label">
                {category.name} <span className="muted small">· {category.kind === 'entree' ? info.inLabel : info.outLabel}</span>
              </p>
              {category.motifs && category.motifs.length > 0 && (
                <p className="tag-list">
                  {category.motifs.map((motif) => (
                    <span key={motif} className="tag">
                      {motif}
                    </span>
                  ))}
                </p>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="day" aria-labelledby="space-operations-title">
        <h2 id="space-operations-title" className="day-title">
          Mouvements
        </h2>
        {operations.length === 0 ? (
          <p className="empty">Aucun mouvement dans cet espace.</p>
        ) : (
          <>
            <div className="card list">
              {operations.slice(0, SHOWN).map((tx) => (
                <button type="button" className="row row-button" key={tx.id} onClick={() => onEdit(tx)}>
                  <div className="row-main">
                    <p className="row-label">{tx.motif || 'Sans motif'}</p>
                    <p className="row-sub muted">
                      {formatDayLabel(tx.date)}
                      {tx.categoryId ? ` · ${names.get(tx.categoryId) ?? 'Autre'}` : ''}
                    </p>
                  </div>
                  <p className={`num ${tx.type === 'entree' ? 'income' : 'expense'}`}>
                    {tx.type === 'entree' ? '+' : '−'} {formatGNF(tx.amount)}
                  </p>
                </button>
              ))}
            </div>
            {operations.length > SHOWN && (
              <p className="muted small">Les {SHOWN} plus récents sont affichés. Tous les mouvements sont dans l’historique.</p>
            )}
          </>
        )}
      </section>
    </>
  );
}
