import { expect, test, type Page } from '@playwright/test';

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const pipeline = (page: Page) => page.getByRole('region', { name: 'Architecture en direct' });
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });

let problems: string[] = [];

test.beforeEach(async ({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  await page.goto('/');
  await expect(page.getByText('Moteurs simulés')).toBeVisible();
});
test.afterEach(() => expect(problems).toEqual([]));

test('discute et affiche les mesures de la réponse', async ({ page }) => {
  await page.getByRole('textbox', { name: 'Message' }).fill('Bonjour');
  await page.keyboard.press('Enter');
  const answer = page.getByRole('article');
  await expect(answer.getByText('Je suis un moteur')).toBeVisible();
  for (const label of ['Débit', 'TTFT', 'Latence p95', 'Entre deux tokens', 'Total']) {
    await expect(answer.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(answer.getByText(/% des .* théoriques/)).toBeVisible();
  await expect(answer.getByText(/\d tokens input$/)).toBeVisible();
  await expect(answer.getByText(/\d tokens output, .*réponse terminée$/)).toBeVisible();
  await expect(pipeline(page).getByText('Ministral 3 14B')).toBeVisible();
  await expect(pipeline(page).getByText('VRAM 9,7 / 19 Go')).toBeVisible();
});

test('change de moteur et de modèle, et garde le choix après rechargement', async ({ page }) => {
  await settings(page).getByText('Ollama', { exact: true }).click();
  await expect(settings(page).getByText('Sera chargé au prochain message')).toBeVisible();
  await expect(settings(page).getByText('Précision du KV cache')).toBeVisible();
  await page.getByRole('textbox', { name: 'Message' }).fill('Bonjour');
  await page.keyboard.press('Enter');
  await expect(pipeline(page).getByText('Ollama', { exact: true })).toBeVisible();
  await expect(settings(page).getByText('En mémoire, prêt à répondre')).toBeVisible();
  await settings(page).getByText('Qwen 3.5 9B', { exact: true }).click();
  await expect(settings(page).getByRole('radio', { name: 'Ollama' })).toBeDisabled();
  await page.reload();
  await expect(settings(page).getByRole('radio', { name: /Qwen 3\.5 9B/ })).toBeChecked();
});

test("affiche le logo de l'entreprise à gauche de chaque modèle", async ({ page }) => {
  for (const [publisher, model] of [
    ['Mistral AI', 'Ministral 3 14B'],
    ['Alibaba', 'Qwen 3.5 9B'],
    ['Z.ai', 'GLM-4.7-Flash'],
  ] as const) {
    const logo = await settings(page).locator(`[data-publisher="${publisher}"]`).boundingBox();
    const name = await settings(page).getByText(model, { exact: true }).boundingBox();
    if (!logo || !name) throw new Error(`Logo ou nom absent pour ${model}`);
    expect(logo.x + logo.width).toBeLessThan(name.x);
  }
});

test('compte les tokens du prompt système pendant la frappe', async ({ page }) => {
  const prompt = settings(page).getByRole('textbox', { name: 'Prompt système' });
  await prompt.fill('Réponds en trois mots.');
  await expect(settings(page).getByText('4 tokens', { exact: true })).toBeVisible();
  await prompt.fill('Bref.');
  await expect(settings(page).getByText('1 token', { exact: true })).toBeVisible();
  await prompt.fill('');
  await expect(settings(page).getByText('Aucun prompt système envoyé.')).toBeVisible();
});

test('réfléchit dans la limite du budget', async ({ page }) => {
  await settings(page).getByText('Qwen 3.5 9B', { exact: true }).click();
  await settings(page).getByText('Courte', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Message' }).fill('Combien de r dans fraise ?');
  await page.getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.getByText('128 tokens, coupée par le budget')).toBeVisible();
  await expect(page.getByText(/dont 128 de réflexion/)).toBeVisible();
});

test('joint une image seulement quand le modèle sait la lire', async ({ page }) => {
  const attach = page.getByRole('button', { name: 'Joindre une image' });
  await expect(attach).toBeDisabled();
  await settings(page).getByText('Qwen 3.5 9B', { exact: true }).click();
  await expect(attach).toBeEnabled();
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'point.png', mimeType: 'image/png', buffer: PIXEL });
  await expect(page.getByAltText('Image jointe 1')).toBeVisible();
  await page.getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.getByAltText('Image envoyée 1')).toBeVisible();
  await expect(page.getByRole('article').getByText('Je suis un moteur')).toBeVisible();
});

test('montre les hésitations du modèle, au clavier aussi', async ({ page }) => {
  await settings(page).getByText('Montrer les distributions').click();
  await page.getByRole('textbox', { name: 'Message' }).fill('Bonjour');
  await page.keyboard.press('Enter');
  const tokens = page.getByRole('group', { name: /Réponse par token/ });
  await tokens.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('list', { name: 'Candidats pour ce token' }).getByRole('listitem')).toHaveCount(
    3,
  );
});

test('compare deux moteurs l’un après l’autre', async ({ page }) => {
  await page.goto('/#/comparer/moteurs');
  const ollama = page.getByRole('region', { name: 'Ollama', exact: true });
  await ollama.getByText('Changer les réglages').click();
  await ollama.getByRole('slider', { name: 'Min-p' }).fill('0.1');
  await expect(ollama.getByText('min-p 0,10')).toBeVisible();
  await expect(page.getByText('Réglages modifiés')).toBeVisible();
  await page.getByRole('button', { name: 'Lancer la comparaison' }).click();
  await expect(page.getByText(/^Ton dernier essai/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Pourquoi' })).toBeVisible();
  for (const side of ['vLLM', 'Ollama']) {
    await expect(
      page.getByRole('region', { name: side, exact: true }).getByText('Je suis un moteur'),
    ).toBeVisible();
  }
  const row = page.getByRole('row', { name: /Débit réel/ });
  await expect(row.getByRole('cell').first()).toContainText('tok/s');
});

test('affiche un essai de référence par défaut dans chaque expérience', async ({ page }) => {
  await page.goto('/#/comparer');
  const tabs = page.getByRole('navigation', { name: 'Expériences' }).getByRole('link');
  await expect(tabs).toHaveCount(6);
  for (const tab of await tabs.all()) {
    await tab.click();
    await expect(tab).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText(/^Essai de référence/).filter({ visible: true })).toHaveCount(1);
    await expect(page.getByRole('row', { name: /Débit réel/ })).toBeVisible();
  }
});

test('garde une comparaison en changeant d’onglet et après rechargement', async ({ page }) => {
  await page.goto('/#/comparer/moteurs');
  const launch = page.getByRole('button', { name: 'Lancer la comparaison' });
  await launch.click();
  await expect(page.getByRole('button', { name: 'Arrêter', exact: true })).toBeVisible();
  // La comparaison continue en arrière-plan et garde le moteur pour elle.
  await page.getByRole('link', { name: 'Température 0 ou 1,5' }).click();
  await expect(launch).toBeDisabled();
  await expect(launch).toBeEnabled();
  await page.getByRole('link', { name: 'vLLM ou Ollama' }).click();
  const vllm = page.getByRole('region', { name: 'vLLM', exact: true });
  await expect(vllm.getByText('Je suis un moteur')).toBeVisible();

  await page.reload();
  await expect(page.getByText(/^Ton dernier essai/)).toBeVisible();
  await expect(vllm.getByText('Je suis un moteur')).toBeVisible();

  await page.getByRole('button', { name: 'Revenir à l’essai de référence' }).click();
  await expect(page.getByText(/^Essai de référence/)).toBeVisible();
  await expect(vllm.getByText('Je suis un moteur')).toBeHidden();
});

test('monte en charge de 1 à 32 requêtes et superpose deux essais', async ({ page }) => {
  await page.goto('/#/charge');
  const run = page.getByRole('button', { name: 'Lancer le test' });
  await run.click();
  await expect(page.getByRole('heading', { name: '32 requêtes simultanées' })).toBeVisible();
  await expect(run).toBeVisible();
  await expect(page.getByRole('row', { name: /^32 vLLM/ })).toBeVisible();

  await page.getByLabel('Modèle et moteur').selectOption('ministral-3-14b.ollama.q4_k_m');
  await run.click();
  await expect(page.getByRole('row', { name: /^32 Ollama/ })).toBeVisible();
  // Les deux essais du même modèle se superposent sans rien cocher.
  await expect(page.getByRole('row', { name: /^32 vLLM/ })).toBeVisible();

  // Au retour sur la page, les deux moteurs sont encore sélectionnés.
  await page.reload();
  await expect(page.getByRole('row', { name: /^32 vLLM/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /^32 Ollama/ })).toBeVisible();

  await page
    .getByRole('button', { name: /Supprimer l'essai/ })
    .first()
    .click();
  await expect(page.getByRole('button', { name: /Supprimer l'essai/ })).toHaveCount(1);
});

test('recalcule la capacité mémoire quand un paramètre bouge', async ({ page }) => {
  await page.goto('/#/memoire');
  const result = page.getByText(/conversations? de .* tokens en même temps/);
  await expect(result).toHaveText(/^26/);
  await page.getByText('4 bits', { exact: true }).click();
  await expect(result).toHaveText(/^92/);
  await page.getByLabel('Octets par paramètre').fill('2');
  await expect(result).toHaveText(/^0/);
  await expect(page.getByText('Les poids seuls dépassent la mémoire')).toBeVisible();
});

test('regroupe les modèles par famille dans le menu de la page Mémoire', async ({ page }) => {
  await page.goto('/#/memoire');
  const groups = page.locator('optgroup');
  await expect(groups).toHaveCount(3);
  const labels = await groups.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('label')));
  expect(labels).toEqual(['Mistral', 'Qwen', 'GLM']);
});

test('rejoue l’échantillonnage et la quantisation en direct', async ({ page }) => {
  await page.goto('/#/concepts');
  await expect(page.getByText('20 candidats en course sur 20')).toBeVisible();
  await page.getByRole('slider', { name: 'Top-k' }).fill('3');
  await expect(page.getByText('3 candidats en course sur 20')).toBeVisible();
  await page.getByRole('slider', { name: 'Température' }).fill('0');
  await expect(page.getByText('1 candidat en course sur 20')).toBeVisible();
  await page.getByLabel('Bits par poids').fill('2');
  await expect(page.getByText('4 valeurs possibles par groupe.')).toBeVisible();
});

test('présente la fiche et les liens des trois modèles', async ({ page }) => {
  await page.goto('/#/modeles');
  await expect(page.getByRole('article')).toHaveCount(3);
  await expect(page.getByRole('link', { name: 'Fiche Hugging Face' })).toHaveCount(3);
  await expect(page.getByText('uvx --from huggingface_hub hf download').first()).toBeVisible();
});

test('garde une réponse en cours quand on change de page', async ({ page }) => {
  await settings(page).getByText('Qwen 3.5 9B', { exact: true }).click();
  await settings(page).getByText('Libre', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Message' }).fill('Réfléchis longtemps');
  await page.keyboard.press('Enter');
  await page.getByRole('link', { name: 'Modèles' }).click();
  await page.getByRole('link', { name: 'Discuter' }).click();
  await expect(page.getByRole('article').getByText('Je suis un moteur')).toBeVisible();
});

test('détaille la machine quand on clique sur la puce', async ({ page }) => {
  const machine = page.getByRole('button', { name: 'Processeur' });
  await expect(page.getByText('Bande passante', { exact: true })).toBeHidden();
  await machine.click();
  const dialog = page.getByRole('dialog', { name: 'Apple M5' });
  await expect(dialog.getByText('24 Go de mémoire unifiée')).toBeVisible();
  await expect(dialog.getByText('19 Go sont allouables au GPU')).toBeVisible();
  await expect(dialog.getByText('10 cœurs : 4 super, 6 à haute efficacité')).toBeVisible();
  await expect(dialog.getByText('153 Go/s')).toBeVisible();
  await dialog.getByRole('button', { name: 'Fermer' }).click();
  await expect(dialog).toBeHidden();
});

test('reste utilisable sur un téléphone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const label of ['Comparer', 'Charge', 'Mémoire', 'Modèles', 'Concepts', 'Discuter']) {
    await page.getByRole('link', { name: label, exact: true }).click();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `débordement sur ${label}`).toBeLessThanOrEqual(0);
  }
  await expect(settings(page)).toBeHidden();
  await page.getByRole('button', { name: 'Réglages' }).click();
  await expect(settings(page)).toBeVisible();
});

test('ne fait jamais défiler le document, seulement ses zones internes', async ({ page }) => {
  // Fenêtre basse : le contenu des panneaux dépasse forcément.
  await page.setViewportSize({ width: 1280, height: 500 });
  // Ollama ajoute un sélecteur en bas du panneau de Discuter.
  await settings(page).getByText('Ollama', { exact: true }).click();
  await expect(settings(page).getByText('Précision du KV cache')).toBeVisible();
  for (const label of ['Discuter', 'Comparer', 'Charge', 'Mémoire', 'Modèles', 'Concepts']) {
    const link = page.getByRole('link', { name: label, exact: true });
    await link.click();
    await expect(link).toHaveAttribute('aria-current', 'page');
    const overflow = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    expect.soft(overflow, `défilement du document sur ${label}`).toBeLessThanOrEqual(0);
  }
});

test('change de thème en haut à droite, et garde le choix après rechargement', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  const button = page.getByRole('button', { name: /^Thème :/ });
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = 'rgb(243, 244, 244)';
  const dark = 'rgb(15, 16, 17)';

  await expect(button).toHaveAccessibleName(/^Thème : système/);
  await expect.poll(background).toBe(light);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(background).toBe(dark);

  await button.click();
  await expect(button).toHaveAccessibleName(/^Thème : clair/);
  await expect.poll(background).toBe(light);

  await page.emulateMedia({ colorScheme: 'light' });
  await button.click();
  await expect(button).toHaveAccessibleName(/^Thème : sombre/);
  await expect.poll(background).toBe(dark);
  await page.reload();
  await expect(button).toHaveAccessibleName(/^Thème : sombre/);
  await expect.poll(background).toBe(dark);

  await button.click();
  await expect(button).toHaveAccessibleName(/^Thème : système/);
  await expect.poll(background).toBe(light);

  const box = await button.boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  if (!box) throw new Error('Bouton de thème sans boîte');
  expect(width - (box.x + box.width)).toBeLessThanOrEqual(24);
});
