// Activité (télémétrie) : synchronisations, connexions, quotas et état des services.
import type { AdminMetrics, AdminTelemetry } from '../../lib/admin';
import { percent, quotaLevel } from '../../lib/admin';
import { formatMoment } from '../../lib/adminData';
import { Fact } from './AccountView';

const ENTITY_LABEL: Record<string, string> = { transaction: 'Mouvements', budget: 'Budgets', email: 'Mails', mashia: 'Mashia', record: 'Autres données' };

export function ActivityView({ metrics, telemetry }: { metrics: AdminMetrics | null; telemetry: AdminTelemetry | null }) {
  const highest = Math.max(1, ...(telemetry?.parJour.map((day) => day.total) ?? []));
  return (
    <>
      {metrics && <ServerCard metrics={metrics} />}
      {telemetry && (
        <>
          <section className="card" aria-labelledby="admin-sync-title">
            <h2 id="admin-sync-title" className="section-title">
              Synchronisations, 30 derniers jours
            </h2>
            <p className="muted small">Dernier envoi reçu : {formatMoment(telemetry.dernierEvenement)}</p>
            {telemetry.parJour.length === 0 && <p className="muted small">Aucun envoi sur la période.</p>}
            <ul className="admin-bars">
              {telemetry.parJour.map((day) => (
                <li key={day.jour}>
                  <span className="muted">{new Date(`${day.jour}T00:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</span>
                  <span className="admin-bar" aria-hidden="true">
                    <span style={{ width: `${percent(day.total, highest)}%` }} />
                  </span>
                  <span className="num">{day.total.toLocaleString('fr-FR')}</span>
                </li>
              ))}
            </ul>
            <h3 className="admin-subtitle">Depuis le début</h3>
            <dl className="admin-facts">
              {Object.entries(telemetry.parType).map(([entity, total]) => (
                <Fact key={entity} label={ENTITY_LABEL[entity] ?? entity} value={total.toLocaleString('fr-FR')} />
              ))}
            </dl>
          </section>
          <section className="card" aria-labelledby="admin-codes-title">
            <h2 id="admin-codes-title" className="section-title">
              Derniers codes de connexion
            </h2>
            {telemetry.codes.length === 0 && <p className="muted small">Aucun code demandé.</p>}
            <ul className="admin-lines">
              {telemetry.codes.map((code, index) => (
                <li key={index}>
                  <span className="admin-wrap">{code.email}</span>
                  <span className="muted small">
                    {formatMoment(code.demandeLe)} · {code.usage === 'admin' ? 'tableau de bord' : 'application'} · {code.utilise ? 'utilisé ou remplacé' : 'non utilisé'} ·{' '}
                    {code.essais} essai(s)
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
      {metrics && (
        <section className="card" aria-labelledby="admin-ai-title">
          <h2 id="admin-ai-title" className="section-title">
            Assistant IA
          </h2>
          {Object.keys(metrics.ia).length === 0 && <p className="muted small">Aucun modèle configuré : l’assistant fonctionne en local.</p>}
          <ul className="admin-lines">
            {Object.entries(metrics.ia).map(([id, model]) => (
              <li key={id}>
                <span className="admin-wrap">{id}</span>
                <span className="muted small">
                  {model.provider} · {model.quotaCooldown ? 'quota atteint' : model.breakerOpen ? 'en pause' : model.available ? 'disponible' : 'indisponible'}
                  {model.lastStatus ? ` · ${model.lastStatus}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function ServerCard({ metrics }: { metrics: AdminMetrics }) {
  const { emails } = metrics;
  const level = quotaLevel(emails.envoyesAujourdhui, emails.quotaJournalier, emails.seuilAlerte);
  const part = percent(emails.envoyesAujourdhui, emails.quotaJournalier);
  return (
    <section className="card" aria-labelledby="admin-server-title">
      <h2 id="admin-server-title" className="section-title">
        Serveur
      </h2>
      <dl className="admin-facts">
        <Fact label="Version" value={metrics.version} />
        <Fact label="Démarré le" value={formatMoment(metrics.startedAt)} />
        <Fact label="Sessions actives" value={String(metrics.comptes.sessionsActives)} />
        <Fact label="Notifications push" value={metrics.push.actif ? `${metrics.push.abonnements} appareil(s)` : 'Désactivées'} />
      </dl>
      <p className="small">
        Mails de la file envoyés aujourd’hui : {emails.envoyesAujourdhui} sur {emails.quotaJournalier}
      </p>
      <div className={`progress${level === 'plein' ? ' over' : ''}`} role="progressbar" aria-label="Quota journalier de mails" aria-valuemin={0} aria-valuemax={100} aria-valuenow={part}>
        <span style={{ width: `${part}%` }} />
      </div>
    </section>
  );
}
