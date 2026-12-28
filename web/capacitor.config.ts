import type { CapacitorConfig } from '@capacitor/cli';

// Coquille Android de MyLittleWallet. L'interface est chargée depuis Cloudflare : une mise à jour web n'exige pas de nouvel APK.
// Ne jamais changer appId ni l'adresse de production : les données locales (IndexedDB) sont liées aux deux.
const PRODUCTION_URL = 'https://mylittlewallet.pages.dev';

// Réservé au test de mise à jour sur émulateur (.github/workflows/android.yml). Refusé pour une version signée de production.
const testUrl = process.env.MLW_TEST_SERVER_URL;

const config: CapacitorConfig = {
  appId: 'com.mylittlewallet.app',
  appName: 'MyLittleWallet',
  // Page locale minimale : affichée seulement au premier lancement sans réseau. Ensuite, le service worker prend le relais.
  webDir: 'native-shell',
  backgroundColor: '#F2F2F7',
  loggingBehavior: 'none',
  server: {
    url: testUrl ?? PRODUCTION_URL,
    errorPath: 'error.html',
    cleartext: Boolean(testUrl),
  },
  android: {
    webContentsDebuggingEnabled: Boolean(testUrl),
  },
  plugins: {
    LocalNotifications: { smallIcon: 'ic_stat_wallet', iconColor: '#D6336C' },
    SystemBars: { initialViewportFitValueHint: 'cover' },
  },
};

export default config;
