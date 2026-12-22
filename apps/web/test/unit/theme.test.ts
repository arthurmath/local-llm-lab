import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, nextTheme, parseTheme, readStoredTheme, storeTheme } from '../../src/lib/theme.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('thème', () => {
  it('retombe sur le système sans choix valide', () => {
    expect(parseTheme(null)).toBe('system');
    expect(parseTheme('sepia')).toBe('system');
    expect(parseTheme('dark')).toBe('dark');
  });

  it('parcourt les trois thèmes en boucle', () => {
    expect(nextTheme('system')).toBe('light');
    expect(nextTheme('light')).toBe('dark');
    expect(nextTheme('dark')).toBe('system');
  });

  it('force le thème choisi et rend la main au système', () => {
    const root = { dataset: {} } as HTMLElement;
    applyTheme('dark', root);
    expect(root.dataset.theme).toBe('dark');
    applyTheme('system', root);
    expect(root.dataset.theme).toBeUndefined();
  });

  it('relit le thème enregistré', () => {
    const items = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
    });
    storeTheme('dark');
    expect(readStoredTheme()).toBe('dark');
  });

  it('reste utilisable quand le stockage est refusé', () => {
    const refuse = () => {
      throw new Error('refusé');
    };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(readStoredTheme()).toBe('system');
    expect(() => storeTheme('dark')).not.toThrow();
    expect(warn).toHaveBeenCalledOnce();
  });
});
