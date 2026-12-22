import { defineConfig, devices } from '@playwright/test';

const PORT = 4391;

/** Moteurs simulés : ces tests vérifient l'app de bout en bout sans GPU ni téléchargement. */
export default defineConfig({
  testDir: 'apps/web/e2e',
  fullyParallel: false,
  // Un seul moteur chargé à la fois : deux tests en parallèle se le disputeraient.
  workers: 1,
  reporter: 'list',
  use: { baseURL: `http://localhost:${PORT}`, locale: 'fr-FR', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run build && node apps/server/src/main.ts',
    url: `http://localhost:${PORT}/api/catalog`,
    env: { LAB_SIMULATED: '1', LAB_PORT: String(PORT), LAB_DATA_DIR: 'test-results/data' },
    reuseExistingServer: false,
  },
});
