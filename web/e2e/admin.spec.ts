import { expect, test, type Page } from '@playwright/test';

// Tableau de bord du propriétaire sur téléphone : ouverture par lien, sans connexion. Serveur simulé.
const KEY = 'e'.repeat(43);
const stamp = '2026-12-20T09:00:00.000Z';
const account = (id: string, email: string, count: number) => ({
  id, email, creeLe: stamp, dernierRappel: null, abonnementsPush: 1, sessions: [{ ouverteLe: stamp, vueLe: stamp, active: true }],
  donnees: {
    transactions: Array.from({ length: count }, (_, i) => ({
      id: `${id}-${i}`, type: i % 4 ? 'depense' : 'entree', amount: 25000 * (i + 1), motif: i % 3 ? 'Riz et condiments pour la semaine' : 'Transport', categoryId: 'c1',
      date: `2026-12-${String(28 - (i % 28)).padStart(2, '0')}`, time: '09:30', paymentMode: 'Orange Money', space: 'personnel', createdAt: stamp, updatedAt: stamp,
    })),
    budgets: [], mashia: [], records: [],
    profile: { updatedAt: stamp, payload: { firstName: 'Awa', monthlyBudget: 500000, finance: { goals: [{ name: 'Moto', target: 9000000 }] }, categories: [{ id: 'c1', name: 'Nourriture', kind: 'depense', active: true }] } },
  },
});
const DATA = {
  serverTime: stamp, comptes: [account('u1', 'premier-compte@example.test', 60), account('u2', 'second-compte-adresse-longue@example.test', 2)],
  telemetrie: { dernierEvenement: stamp, parJour: [{ jour: '2026-12-20', total: 120 }, { jour: '2026-12-19', total: 30 }], parType: { transaction: 150 }, codes: [{ email: 'premier-compte@example.test', usage: 'login', demandeLe: stamp, utilise: true, essais: 1 }] },
};
const METRICS = {
  version: '4.1.0', serverTime: stamp, startedAt: stamp, comptes: { total: 2, sessionsActives: 2, codesAujourdhui: 0 }, donnees: { transactions: 62, mashia: 0, budgets: 0, evenements: 150 },
  emails: { actif: true, statuts: { sent: 1 }, envoyesAujourdhui: 1, quotaJournalier: 300, seuilAlerte: 250 }, push: { actif: true, abonnements: 2 },
  ia: { 'gemini-flash': { provider: 'gemini', available: true, breakerOpen: false, quotaCooldown: false, lastStatus: 'ok' } },
};
const mail = { id: 'm', destinataire: 'premier-compte@example.test', objet: 'Rappel : aucune saisie depuis 24 heures', date: '2026-12-20T10:00:00.000+01:00', etats: ['opened', 'requests', 'delivered'] };

async function serve(page: Page, databaseUp: boolean) {
  await page.route('**/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== 'OPTIONS' && path.startsWith('/v1/admin/') && route.request().headers()['x-admin-key'] !== KEY) return route.fulfill({ status: 401, json: {} });
    if (path === '/v1/admin/emails') return route.fulfill({ json: { file: databaseUp ? [] : null, brevo: { disponible: true, jours: 90, incomplet: false, emails: [mail] } } });
    if (path.startsWith('/v1/admin/') && !databaseUp) return route.fulfill({ status: 503, json: { code: 'database' } });
    if (path === '/v1/admin/data') return route.fulfill({ json: DATA });
    if (path === '/v1/admin/metrics') return route.fulfill({ json: METRICS });
    return route.fulfill({ json: { ok: true, auth: true, features: {} } });
  });
}

const overflow = (page: Page) => page.locator('.admin-page').evaluate((node) => node.scrollWidth - node.clientWidth);

test('le lien ouvre toutes les données sans connexion, à 360 px', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 360, height: 740 });
  await serve(page, true);
  await page.goto(`/#/dev/admin?cle=${KEY}`);
  await expect(page.getByRole('heading', { name: 'premier-compte@example.test' })).toBeVisible();
  expect(page.url()).not.toContain(KEY);
  expect(await overflow(page)).toBe(0);
  await page.screenshot({ path: 'test-results/admin-comptes.png' });

  await expect(page.locator('.admin-list > li')).toHaveCount(50);
  await page.getByRole('button', { name: 'Afficher plus (10)' }).click();
  await expect(page.locator('.admin-list > li')).toHaveCount(60);
  await page.getByRole('searchbox').fill('transport');
  await expect(page.locator('.admin-list > li')).toHaveCount(20);
  await page.locator('.admin-list summary').first().click();
  await expect(page.locator('.admin-fields').first()).toContainText('Orange Money');
  await page.screenshot({ path: 'test-results/admin-detail.png' });

  await page.getByRole('button', { name: /^second-compte/ }).click();
  await page.getByRole('button', { name: /^Réglages/ }).click();
  await page.locator('.admin-list summary', { hasText: 'Finances' }).click();
  await expect(page.locator('.admin-fields', { hasText: 'Moto' })).toBeVisible();
  expect(await overflow(page)).toBe(0);

  await page.getByRole('button', { name: 'Mails' }).click();
  await expect(page.getByText('Rappel : aucune saisie depuis 24 heures').first()).toBeVisible();
  await page.screenshot({ path: 'test-results/admin-mails.png' });
  await page.getByRole('button', { name: 'Activité' }).click();
  await expect(page.getByText('gemini-flash')).toBeVisible();
  expect(await overflow(page)).toBe(0);
  await page.screenshot({ path: 'test-results/admin-activite.png', fullPage: true });

  // Deuxième ouverture, sans le lien : toujours aucune connexion.
  await page.goto('/#/dev/admin');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'premier-compte@example.test' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('base arrêtée : le message est clair et les mails restent lisibles', async ({ page }) => {
  await serve(page, false);
  await page.goto(`/#/dev/admin?cle=${KEY}`);
  await expect(page.getByRole('alert')).toContainText('base de données ne répond pas');
  await page.screenshot({ path: 'test-results/admin-base-arretee.png' });
  await page.getByRole('button', { name: 'Mails' }).click();
  await expect(page.getByText('Rappel : aucune saisie depuis 24 heures').first()).toBeVisible();
});

test('sans lien ni session, rien ne s’affiche', async ({ page }) => {
  await serve(page, true);
  await page.goto('/#/dev/admin');
  await expect(page.getByLabel('Adresse de connexion')).toBeVisible();
});

test('le lien collé dans la page déjà ouverte suffit', async ({ page }) => {
  await serve(page, true);
  await page.goto('/#/dev/admin');
  await expect(page.getByLabel('Adresse de connexion')).toBeVisible();
  await page.evaluate((key) => {
    window.location.hash = `#/dev/admin?cle=${key}`;
  }, KEY);
  await expect(page.getByRole('heading', { name: 'premier-compte@example.test' })).toBeVisible();
  expect(page.url()).not.toContain(KEY);
});
