export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

/** Clé et valeurs relues par le script en ligne de index.html : les garder identiques. */
const STORAGE_KEY = 'local-llm-lab.theme.v1';

export function parseTheme(stored: string | null): Theme {
  return THEMES.find((theme) => theme === stored) ?? 'system';
}

export function nextTheme(theme: Theme): Theme {
  return THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length] ?? 'system';
}

export function readStoredTheme(): Theme {
  try {
    return parseTheme(localStorage.getItem(STORAGE_KEY));
  } catch {
    return 'system';
  }
}

export function storeTheme(theme: Theme): void {
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch (cause) {
    // Stockage refusé (navigation privée) : le thème vaut alors le temps de l'onglet.
    console.warn('Thème non enregistré :', cause);
  }
}

/** tokens.css traduit data-theme en color-scheme, dont dépendent toutes les couleurs. */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
}
