// Mise à jour : nouvelle version de l'application Android, ou versions devenues incompatibles entre elles.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { checkVersions, getVersions, isPostponed, postponeUpdate, subscribeVersions, updateAvailable, type NativeRelease } from '../../lib/versions';
import { reloadApp } from '../../lib/reload';
import { Sheet } from '../../ui/Sheet';

export function UpdateDetails({ release }: { release: NativeRelease }) {
  return (
    <>
      <p>
        Version <strong className="num">{release.versionName}</strong>
      </p>
      {release.notes.length > 0 && (
        <ul className="update-notes">
          {release.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      <p className="muted small">
        Le téléchargement s’ouvre dans le navigateur. Ouvre ensuite le fichier et confirme l’installation : elle remplace la version actuelle et garde
        tes données. Ne désinstalle pas l’application.
      </p>
    </>
  );
}

// blocked : une autre fenêtre est ouverte (autorisation, saisie, assistant). La mise à jour attend sa fermeture.
export function UpdateGate({ blocked }: { blocked: boolean }) {
  const versions = useSyncExternalStore(subscribeVersions, getVersions);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    void checkVersions();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkVersions();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  const release = updateAvailable(versions);
  const required = versions.compatibility === 'native-too-old';
  const open = release !== null && !blocked && !closed && (required || !isPostponed(release.versionCode));

  function later() {
    if (release && !required) postponeUpdate(release.versionCode);
    setClosed(true);
  }

  return (
    <>
      {versions.compatibility === 'web-too-old' && (
        <div className="version-banner" role="status">
          <span>Une nouvelle version de l’interface est nécessaire.</span>
          <button type="button" className="btn-secondary" onClick={() => void reloadApp()}>
            Recharger
          </button>
        </div>
      )}
      {versions.compatibility === 'api-too-old' && (
        <div className="version-banner" role="status">
          <span>Le serveur est en cours de mise à jour. Tes saisies restent enregistrées sur ce téléphone.</span>
        </div>
      )}
      <Sheet open={open} title="Mise à jour disponible" placement="center" onClose={later}>
        {release && (
          <>
            {required && <p>Cette version de l’application est trop ancienne : certaines fonctions ne marcheront plus sans la mise à jour.</p>}
            <UpdateDetails release={release} />
            <div className="actions">
              {/* Lien externe : Capacitor l'ouvre dans le navigateur du téléphone. */}
              <a className="btn-primary" href={release.apkUrl} onClick={() => setClosed(true)}>
                Télécharger
              </a>
              <button type="button" className="btn-secondary" onClick={later}>
                Plus tard
              </button>
            </div>
          </>
        )}
      </Sheet>
    </>
  );
}
