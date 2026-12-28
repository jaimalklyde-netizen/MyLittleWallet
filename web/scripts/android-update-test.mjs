// Test de mise à jour réelle sur un appareil Android branché (émulateur en CI) :
// installer v1, accorder les permissions, créer des données, installer v2 par-dessus, vérifier que tout est conservé.
// Usage : node scripts/android-update-test.mjs v1.apk v2.apk   (interface de test servie sur http://127.0.0.1:4173)
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { _android } from '@playwright/test';

const [v1, v2] = process.argv.slice(2);
const PKG = 'com.mylittlewallet.app';
const OUT = 'android-test-results';
mkdirSync(OUT, { recursive: true });

const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const shell = (command) => adb('shell', command);
const packageInfo = () => {
  const dump = shell(`dumpsys package ${PKG}`);
  const read = (pattern) => dump.match(pattern)?.[1]?.trim();
  return {
    code: Number(read(/versionCode=(\d+)/)),
    firstInstall: read(/firstInstallTime=(.+)/),
    lastUpdate: read(/lastUpdateTime=(.+)/),
    granted: (name) => new RegExp(`android\\.permission\\.${name}: granted=true`).test(dump),
  };
};

const results = [];
function check(label, ok, detail = '') {
  results.push({ label, ok });
  console.log(`${ok ? 'OK   ' : 'ECHEC'} ${label}${detail ? ` (${detail})` : ''}`);
  if (!ok) throw new Error(`Échec : ${label} ${detail}`);
}

function screenshot(name) {
  writeFileSync(`${OUT}/${name}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 }));
}

// Boîte de dialogue du système (hors de la page) : lue puis touchée comme le ferait une personne.
async function tapSystem(pattern, timeout = 30_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      shell('uiautomator dump /sdcard/ui.xml');
      const nodes = shell('cat /sdcard/ui.xml').match(/<node [^>]*>/g) ?? [];
      // Émulateur lent : la fenêtre « Pixel Launcher isn't responding » passe devant ; on la ferme avant de continuer.
      const launcherStuck = nodes.some((n) => n.includes('text="Pixel Launcher '));
      const node = nodes.find((n) => (launcherStuck ? /text="Close app"/ : pattern).test(n));
      const box = node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
      if (box) {
        const [x1, y1, x2, y2] = box.slice(1).map(Number);
        shell(`input tap ${(x1 + x2) / 2} ${(y1 + y2) / 2}`);
        if (!launcherStuck) return;
      }
    } catch {
      // Écran en mouvement : nouvel essai.
    }
    await sleep(1_000);
  }
  throw new Error(`Élément système introuvable : ${pattern}`);
}

const [device] = await _android.devices();
async function launch() {
  shell(`am start -W -n ${PKG}/.MainActivity`);
  const webview = await device.webView({ pkg: PKG }, { timeout: 60_000 });
  const page = await webview.page();
  page.setDefaultTimeout(30_000);
  return page;
}
async function stop() {
  shell(`am force-stop ${PKG}`);
  await sleep(1_500);
}

// Compte de test préparé dans IndexedDB (comme web/e2e) : aucun appel au vrai serveur.
const seedProfile = () =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open('mylittlewallet');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const tx = request.result.transaction('profile', 'readwrite');
      const store = tx.objectStore('profile');
      const current = store.get('me');
      current.onsuccess = () =>
        store.put({
          ...current.result, onboardingDone: true, sessionToken: 'e2e', accountEmail: 'e2e@example.test', firstName: 'Test',
          tourDone: true, tourHidden: true, fullUploadDone: true, legacyOutboxDone: true, lastFullSyncDay: '9999-12-31',
        });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
  });

let server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'], { stdio: 'ignore', detached: true });
const stopServer = () => {
  if (server) process.kill(-server.pid);
  server = null;
};

try {
  await sleep(4_000);
  adb('reverse', 'tcp:4173', 'tcp:4173');

  // ---- Version 1 ----
  // Émulateur lent : la fenêtre « Pixel Launcher ne répond pas » couvrirait l'écran testé. Notre application, elle, reste contrôlée.
  adb('install', v1);
  const before = packageInfo();
  let page = await launch();
  await page.locator('h1').first().waitFor();
  check('v1 : l’interface distante s’affiche', true, `versionCode ${before.code}`);
  check('v1 : passerelle native active', await page.evaluate(() => window.Capacitor?.isNativePlatform() === true));
  await page.evaluate(seedProfile);
  await page.evaluate(() => localStorage.setItem('mlw-theme', 'pink'));
  await page.reload();

  await page.getByRole('heading', { name: 'Notifications' }).waitFor();
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await tapSystem(/permission_allow_button"/);
  await page.getByRole('heading', { name: 'Mise à jour disponible' }).waitFor();
  screenshot('1-mise-a-jour-disponible');
  check('v1 : écran « Mise à jour disponible » avec version et nouveautés', await page.getByText('0.9.1').first().isVisible() && await page.getByText('Test de mise à jour').first().isVisible());
  await page.getByRole('dialog').getByRole('button', { name: 'Plus tard' }).click();
  shell(`pm grant ${PKG} android.permission.ACCESS_COARSE_LOCATION`);
  shell(`pm grant ${PKG} android.permission.ACCESS_FINE_LOCATION`);
  check('v1 : notifications accordées par la fenêtre Android', packageInfo().granted('POST_NOTIFICATIONS'));

  await page.getByRole('button', { name: 'Nouvelle saisie' }).click();
  const pad = page.getByRole('group', { name: 'Pavé numérique' });
  for (const digit of '25000') await pad.getByRole('button', { name: digit, exact: true }).click();
  await page.getByPlaceholder('Ex. riz, taxi, crédit').fill('riz avant mise à jour');
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await page.getByText(/Dépense enregistrée/).waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await sleep(3_000);
  const planned = await page.evaluate(async () => (await window.Capacitor.Plugins.LocalNotifications.getPending()).notifications.length);
  check('v1 : rappels programmés sur le téléphone', planned > 0, `${planned}`);

  // ---- Version 2 par-dessus, sans désinstaller ----
  await stop();
  adb('install', '-r', v2);
  const after = packageInfo();
  check('v2 : versionCode augmenté', after.code > before.code, `${before.code} vers ${after.code}`);
  check('v2 : même installation, mise à jour et non réinstallation', after.firstInstall === before.firstInstall && after.lastUpdate !== before.lastUpdate);
  check('v2 : notifications toujours accordées', after.granted('POST_NOTIFICATIONS'));
  check('v2 : localisation toujours accordée', after.granted('ACCESS_FINE_LOCATION') && after.granted('ACCESS_COARSE_LOCATION'));

  page = await launch();
  await page.getByRole('heading', { name: /Bonjour/ }).waitFor();
  await sleep(3_000);
  check('v2 : aucune nouvelle demande de notification', (await page.locator('dialog[open]').count()) === 0);
  check('v2 : thème conservé', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'pink');
  await page.getByRole('link', { name: 'Historique', exact: true }).click();
  await page.getByText('riz avant mise à jour').first().waitFor();
  screenshot('2-donnees-apres-mise-a-jour');
  check('v2 : dépense conservée', true);
  await page.getByRole('link', { name: 'Réglages', exact: true }).click();
  await page.getByText('Application Android à jour.').waitFor();
  check('v2 : plus de mise à jour proposée', true);

  // ---- Bouton retour ----
  shell('input keyevent KEYCODE_BACK');
  await page.getByText('riz avant mise à jour').first().waitFor();
  check('bouton retour : page précédente', true);

  // ---- Hors ligne ----
  await stop();
  stopServer();
  adb('reverse', '--remove-all');
  shell('svc wifi disable');
  shell('svc data disable');
  page = await launch();
  await page.getByRole('heading', { name: /Bonjour/ }).waitFor();
  screenshot('3-hors-ligne');
  check('hors ligne : l’application s’ouvre avec ses données', await page.getByText('riz avant mise à jour').first().isVisible());

  // ---- Protection : pas de retour en arrière ----
  let refused = false;
  try {
    adb('install', '-r', v1);
  } catch {
    refused = true;
  }
  check('retour à une version plus ancienne refusé par Android', refused && packageInfo().code === after.code);
} catch (error) {
  screenshot('echec');
  writeFileSync(`${OUT}/logcat.txt`, adb('logcat', '-d', '-t', '3000'));
  console.error(error);
  process.exitCode = 1;
} finally {
  stopServer();
  writeFileSync(`${OUT}/resultats.json`, JSON.stringify(results, null, 2));
  await device?.close();
}
process.exit();
