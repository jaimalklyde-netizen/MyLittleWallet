import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './styles.css';
import { App } from './App';
import { applyTheme, readThemePref, watchSystemTheme } from './theme';
import { seedIfEmpty } from './seed';
import { requestPersistentStorage } from './persist';
import { Sentry, startMonitoring } from './lib/monitoring';
import { handleBackButton, isNativeApp } from './lib/native';
import { refreshNativePermission } from './lib/notify';
import { captureAdminKey } from './lib/admin';
import { reloadWhenIdle } from './lib/reload';

// Avant tout le reste : la clé du lien personnel quitte l'adresse avant le démarrage du suivi des erreurs.
captureAdminKey();
startMonitoring();

applyTheme(readThemePref());
watchSystemTheme();
registerSW({ immediate: true, onNeedReload: reloadWhenIdle });
void requestPersistentStorage();
void seedIfEmpty().catch((err: unknown) => console.error('Initialisation des données', err));

// Application Android : l'état réel de l'autorisation est lu avant le premier affichage (une seconde au plus),
// pour ne jamais redemander une permission déjà accordée.
if (isNativeApp()) {
  handleBackButton();
  await Promise.race([refreshNativePermission().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 1_000))]);
}

// React 19 : les erreurs de rendu remontent à Sentry (sans effet tant que le DSN n'est pas défini).
createRoot(document.getElementById('root')!, {
  onUncaughtError: Sentry.reactErrorHandler(),
  onCaughtError: Sentry.reactErrorHandler(),
  onRecoverableError: Sentry.reactErrorHandler(),
}).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
