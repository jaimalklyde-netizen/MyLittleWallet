// Données complètes d'un compte : fiche, totaux par espace, puis chaque rubrique.
import { useMemo, useState } from 'react';
import type { AdminAccount } from '../../lib/admin';
import { buildSections, formatMoment, spaceTotals } from '../../lib/adminData';
import { formatGNF } from '../../format';
import { ItemList } from './ItemList';

export function AccountView({ account }: { account: AdminAccount }) {
  const sections = useMemo(() => buildSections(account.donnees), [account]);
  const totals = useMemo(() => spaceTotals(account.donnees.transactions), [account]);
  const [sectionId, setSectionId] = useState('mouvements');
  const section = sections.find((item) => item.id === sectionId) ?? sections[0];
  return (
    <>
      <section className="card" aria-labelledby="admin-account-title">
        <h2 id="admin-account-title" className="section-title admin-wrap">
          {account.email}
        </h2>
        <dl className="admin-facts">
          <Fact label="Créé le" value={formatMoment(account.creeLe)} />
          <Fact label="Dernière activité" value={formatMoment(account.sessions[0]?.vueLe)} />
          <Fact label="Sessions actives" value={String(account.sessions.filter((item) => item.active).length)} />
          <Fact label="Appareils avec notifications" value={String(account.abonnementsPush)} />
          <Fact label="Dernier rappel" value={formatMoment(account.dernierRappel)} />
        </dl>
        {account.sessions.length > 0 && (
          <details className="admin-sessions">
            <summary>Détail des sessions ({account.sessions.length})</summary>
            <ul className="admin-lines">
              {account.sessions.map((session, index) => (
                <li key={index}>
                  <span>Vue le {formatMoment(session.vueLe)}</span>
                  <span className="muted small">
                    Ouverte le {formatMoment(session.ouverteLe)} · {session.active ? 'active' : 'fermée'}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
        {totals.map((total) => (
          <div key={total.space} className="admin-total">
            <strong>{total.label}</strong>
            <span className="num admin-value is-in">+{formatGNF(total.incomes)}</span>
            <span className="num admin-value is-out">−{formatGNF(total.expenses)}</span>
          </div>
        ))}
      </section>
      <div className="chips" role="group" aria-label="Rubriques">
        {sections.map((item) => (
          <button key={item.id} type="button" className="chip" aria-pressed={item.id === section.id} onClick={() => setSectionId(item.id)}>
            {item.label} {item.items.length}
          </button>
        ))}
      </div>
      <ItemList key={section.id} items={section.items} label={section.label} empty={`${section.label} : rien d’enregistré sur le serveur.`} />
    </>
  );
}

export function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
