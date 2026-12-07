import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './styles.css';
import { App } from './App';
import { applyTheme, readThemePref, watchSystemTheme } from './theme';
import { seedIfEmpty } from './seed';
import { requestPersistentStorage } from './persist';
import { Sentry, startMonitoring } from './lib/monitoring';

startMonitoring();

applyTheme(readThemePref());
watchSystemTheme();
registerSW({ immediate: true });
void requestPersistentStorage();
void seedIfEmpty().catch((err: unknown) => console.error('Initialisation des données', err));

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
