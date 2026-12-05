import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link } from 'react-router';
import { db, type Category } from '../db';
import { requestSync } from '../lib/sync/engine';

// Gestion des catégories : ajout, archivage. Les catégories archivées restent visibles dans l'historique.
export function Categories() {
  const categories = useLiveQuery(() => db.categories.toArray(), [], []);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Category['kind']>('depense');

  async function add() {
    const trimmed = name.trim();
    if (!trimmed) return;
    await db.categories.add({ id: `cat-${crypto.randomUUID()}`, name: trimmed, kind, active: true });
    setName('');
    void requestSync();
  }

  async function toggle(category: Category) {
    await db.categories.update(category.id, { active: !category.active });
    void requestSync();
  }

  const groups: { kind: Category['kind']; title: string }[] = [
    { kind: 'depense', title: 'Dépenses' },
    { kind: 'entree', title: 'Entrées' },
  ];

  return (
    <>
      <Link to="/reglages" className="back-link">
        ‹ Réglages
      </Link>
      <h1 className="title">Catégories</h1>

      {groups.map((group) => (
        <section key={group.kind} className="card list" aria-label={group.title}>
          <h2 className="section-title">{group.title}</h2>
          {categories
            .filter((c) => c.kind === group.kind)
            .map((c) => (
              <div className="row" key={c.id}>
                <p className={`row-label ${c.active ? '' : 'muted'}`}>{c.name}</p>
                <button type="button" className="link-button" onClick={() => void toggle(c)}>
                  {c.active ? 'Archiver' : 'Réactiver'}
                </button>
              </div>
            ))}
        </section>
      ))}

      <section className="card" aria-label="Nouvelle catégorie">
        <h2 className="section-title">Nouvelle catégorie</h2>
        <label className="field">
          <span>Nom</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Ex. Tontine" />
        </label>
        <div className="segmented segmented-two" role="group" aria-label="Sens de la catégorie">
          <button type="button" aria-pressed={kind === 'depense'} onClick={() => setKind('depense')}>
            Dépense
          </button>
          <button type="button" aria-pressed={kind === 'entree'} onClick={() => setKind('entree')}>
            Entrée
          </button>
        </div>
        <div className="actions">
          <button type="button" className="btn-primary" disabled={!name.trim()} onClick={() => void add()}>
            Ajouter
          </button>
        </div>
      </section>
    </>
  );
}
