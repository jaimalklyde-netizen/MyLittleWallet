// Liste de lecture : recherche, lignes qui se déplient pour montrer tous leurs champs, affichage par paquets de 50.
import { useMemo, useState } from 'react';
import { filterItems, type DataItem } from '../../lib/adminData';

const PAGE = 50;

export function ItemList({ items, label, empty }: { items: DataItem[]; label: string; empty: string }) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const found = useMemo(() => filterItems(items, query), [items, query]);
  if (items.length === 0) return <p className="muted small">{empty}</p>;
  return (
    <>
      <div className="search">
        <input
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(PAGE);
          }}
          placeholder="Rechercher"
          aria-label={`Rechercher dans ${label}`}
          enterKeyHint="search"
        />
      </div>
      <p className="muted small admin-count" role="status">
        {found.length === items.length ? `${items.length} au total` : `${found.length} sur ${items.length}`}
      </p>
      <ul className="card list admin-list" aria-label={label}>
        {found.slice(0, limit).map((item) => (
          <li key={item.id}>
            <details>
              <summary className="row">
                <span className="row-main">
                  <span className={`row-label${item.deleted ? ' admin-deleted' : ''}`}>{item.title}</span>
                  <span className="muted row-sub">
                    {item.deleted ? 'Supprimé · ' : ''}
                    {item.sub}
                  </span>
                </span>
                {item.value && <span className={`num admin-value${item.tone ? ` is-${item.tone}` : ''}`}>{item.value}</span>}
              </summary>
              <dl className="admin-fields">
                {item.fields.map(([name, value], index) => (
                  <div key={index}>
                    <dt>{name}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </details>
          </li>
        ))}
      </ul>
      {found.length > limit && (
        <button type="button" className="btn-secondary admin-more" onClick={() => setLimit(limit + PAGE)}>
          Afficher plus ({found.length - limit})
        </button>
      )}
    </>
  );
}
