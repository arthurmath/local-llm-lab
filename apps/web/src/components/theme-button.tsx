import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { applyTheme, nextTheme, readStoredTheme, storeTheme, type Theme } from '../lib/theme.ts';

const LOOK: Record<Theme, { label: string; icon: LucideIcon }> = {
  system: { label: 'système', icon: Monitor },
  light: { label: 'clair', icon: Sun },
  dark: { label: 'sombre', icon: Moon },
};

/** Chaque clic passe au thème suivant : système, clair, sombre. */
export function ThemeButton() {
  const [theme, setTheme] = useState(readStoredTheme);
  const { label, icon: Icon } = LOOK[theme];
  const next = nextTheme(theme);
  const description = `Thème : ${label}. Passer à : ${LOOK[next].label}`;

  return (
    <button
      type="button"
      className="icon-button"
      title={description}
      aria-label={description}
      onClick={() => {
        applyTheme(next);
        storeTheme(next);
        setTheme(next);
      }}
    >
      <Icon aria-hidden="true" />
    </button>
  );
}
