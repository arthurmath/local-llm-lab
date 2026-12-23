import { writeFile } from 'node:fs/promises';
import type { CatalogResponse } from '@lab/shared';
import { chromium } from '@playwright/test';
import { EXPERIMENTS } from '../src/data/experiments.ts';

/**
 * Mesure les essais de référence de la page Comparer sur les vrais moteurs. L'app doit déjà tourner.
 * Passer par la page garantit que la référence est exactement ce qu'un utilisateur aurait obtenu.
 */
const url = process.env.LAB_URL ?? 'http://localhost:4300';
const output = new URL('../src/data/recorded-comparisons.json', import.meta.url);
const TIMEOUT_MS = 10 * 60_000;

const catalog = (await (await fetch(`${url}/api/catalog`)).json()) as CatalogResponse;
if (catalog.simulated) throw new Error('Moteurs simulés : ces mesures ne peuvent pas servir de référence.');

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const recorded: Record<string, unknown> = {};
  for (const { id, title } of EXPERIMENTS) {
    await page.goto(`${url}/#/comparer/${id}`);
    const launch = page.getByRole('button', { name: 'Lancer la comparaison' });
    await launch.click();
    await page.getByRole('button', { name: 'Arrêter', exact: true }).waitFor();
    await launch.waitFor({ timeout: TIMEOUT_MS });
    const stored = await page.evaluate(
      (key) => localStorage.getItem(key),
      `local-llm-lab.comparison.v1.${id}`,
    );
    if (!stored) throw new Error(`« ${title} » n'est pas allée au bout.`);
    recorded[id] = JSON.parse(stored);
    console.log(`${title} : enregistrée`);
  }
  // Écrit à la fin seulement : un échec en route laisse les références précédentes intactes.
  await writeFile(output, `${JSON.stringify(recorded)}\n`);
} finally {
  await browser.close();
}
