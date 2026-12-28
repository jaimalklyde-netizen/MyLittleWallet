import { expect, test, type Page } from '@playwright/test';

// Parcours clés sur le build de production, sans réseau : l'API et Sentry sont coupés (aucun appel réel).
// Le profil est préparé dans IndexedDB (inscription et visite guidée considérées comme faites).
async function enterApp(page: Page, prompts = false) {
  if (!prompts) {
    // Fenêtres d'entrée testées à part : guide déjà vu, notifications déjà autorisées.
    // Chromium sans interface refuse les notifications malgré grantPermissions : l'autorisation est simulée.
    await page.addInitScript(() => {
      sessionStorage.setItem('mlw-install-guide-seen', '1');
      Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
    });
  }
  await page.route(/onrender\.com|sentry\.io/, (route) => route.fulfill({ status: 503, body: '' }));
  await page.goto('/');
  await expect(page.locator('h1').first()).toBeVisible();
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('mylittlewallet');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction('profile', 'readwrite');
          const store = tx.objectStore('profile');
          const current = store.get('me');
          current.onsuccess = () => {
            store.put({
              ...current.result,
              onboardingDone: true,
              sessionToken: 'e2e',
              accountEmail: 'e2e@example.test',
              firstName: 'Test',
              tourDone: true,
              tourHidden: true,
              fullUploadDone: true,
              legacyOutboxDone: true,
              lastFullSyncDay: '9999-12-31',
            });
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  await page.reload();
  if (!prompts) await expect(page.getByRole('heading', { name: /Bonjour/ })).toBeVisible();
}

async function addExpense(page: Page, digits: string, motif: string) {
  await page.getByRole('button', { name: 'Nouvelle saisie' }).click();
  const pad = page.getByRole('group', { name: 'Pavé numérique' });
  for (const digit of digits) await pad.getByRole('button', { name: digit, exact: true }).click();
  await page.getByPlaceholder('Ex. riz, taxi, crédit').fill(motif);
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByText(/Dépense enregistrée/)).toBeVisible();
}

test('saisie d’une dépense, visible dans l’historique', async ({ page }) => {
  await enterApp(page);
  await addExpense(page, '25000', 'riz');
  await page.getByRole('link', { name: 'Historique', exact: true }).click();
  await expect(page.getByText('riz').first()).toBeVisible();
});

test('budget mensuel global enregistré', async ({ page }) => {
  await enterApp(page);
  await page.getByRole('link', { name: 'Réglages', exact: true }).click();
  const field = page.getByLabel('Budget mensuel global');
  await field.fill('500000');
  await field.press('Enter');
  // L'écriture locale est asynchrone : recharger avant sa fin l'annulerait.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<number>((resolve, reject) => {
            const request = indexedDB.open('mylittlewallet');
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const count = request.result.transaction('budgets').objectStore('budgets').count();
              count.onsuccess = () => {
                request.result.close();
                resolve(count.result);
              };
            };
          }),
      ),
    )
    .toBe(1);
  await page.reload();
  await page.getByRole('link', { name: 'Réglages', exact: true }).click();
  await expect(page.getByLabel('Budget mensuel global')).toHaveValue('500000');
});

test('sauvegarde puis restauration après perte des données', async ({ page }) => {
  await enterApp(page);
  await addExpense(page, '12000', 'taxi');
  await page.getByRole('link', { name: 'Réglages', exact: true }).click();

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Télécharger une sauvegarde' }).click();
  const file = await (await downloading).path();
  expect(file).toBeTruthy();

  // Perte des opérations sur l'appareil.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('mylittlewallet');
        request.onsuccess = () => {
          const tx = request.result.transaction('transactions', 'readwrite');
          tx.objectStore('transactions').clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        };
      }),
  );

  await page.locator('label:has-text("Restaurer une sauvegarde") input[type=file]').setInputFiles(file!);
  await expect(page.getByText(/élément\(s\) restauré\(s\)/)).toBeVisible();
  await page.getByRole('link', { name: 'Historique', exact: true }).click();
  await expect(page.getByText('taxi').first()).toBeVisible();
});

test('écran Finances : récurrence ajoutée et échéancier de dette', async ({ page }) => {
  await enterApp(page);
  await page.goto('/#/finances');
  await expect(page.getByRole('heading', { name: 'Finances' })).toBeVisible();
  await page.getByLabel('Motif').fill('Loyer');
  await page.getByLabel('Montant (GNF)').fill('500000');
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(page.getByText(/Loyer · 500/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Remboursement des dettes' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Portefeuilles' })).toBeVisible();
});

test('entrée : guide d’installation puis fenêtre des notifications avec OK pour seul choix', async ({ page }) => {
  await enterApp(page, true);
  const guide = page.getByRole('dialog', { name: /écran d’accueil/ });
  await expect(guide).toBeVisible();
  await guide.getByRole('button', { name: 'J’ai compris' }).click();
  const gate = page.getByRole('dialog', { name: /Notifications/ });
  await expect(gate).toBeVisible();
  await expect(gate.getByRole('button')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(gate).toBeVisible();
});
