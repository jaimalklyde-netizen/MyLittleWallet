// Réglages : versions de l'interface, de l'application Android et du serveur.
import { useState, useSyncExternalStore } from 'react';
import { checkVersions, getVersions, subscribeVersions, updateAvailable, WEB_VERSION } from '../../lib/versions';
import { UpdateDetails } from './UpdateGate';

export function VersionsCard() {
  const versions = useSyncExternalStore(subscribeVersions, getVersions);
  const [busy, setBusy] = useState(false);
  const release = updateAvailable(versions);

  async function check() {
    setBusy(true);
    await checkVersions(true);
    setBusy(false);
  }

  return (
    <section className="card" aria-labelledby="versions-title">
      <h2 id="versions-title" className="section-title">
        Versions
      </h2>
      <p className="muted">
        Interface : <span className="num">{WEB_VERSION}</span>
      </p>
      {versions.native && (
        <p className="muted">
          Application Android : <span className="num">{versions.native.name}</span> (<span className="num">{versions.native.build}</span>)
        </p>
      )}
      {versions.native && (
        <>
          {release ? (
            <>
              <UpdateDetails release={release} />
              <a className="btn-primary" href={release.apkUrl}>
                Télécharger la mise à jour
              </a>
            </>
          ) : (
            <p className="muted small" role="status">
              {versions.check === 'ok' ? 'Application Android à jour.' : 'Recherche de mise à jour impossible pour l’instant.'}
            </p>
          )}
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => void check()}>
            {busy ? 'Recherche…' : 'Rechercher une mise à jour'}
          </button>
        </>
      )}
    </section>
  );
}
