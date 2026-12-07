import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './styles.css';
import { App } from './App';
import { applyTheme, readThemePref, watchSystemTheme } from './theme';
import { seedIfEmpty } from './seed';
import { requestPersistentStorage } from './persist';
import { startMonitoring } from './lib/monitoring';

startMonitoring();

applyTheme(readThemePref());
watchSystemTheme();
registerSW({ immediate: true });
void requestPersistentStorage();
void seedIfEmpty().catch((err: unknown) => console.error('Initialisation des données', err));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
