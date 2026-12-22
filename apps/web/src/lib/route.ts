import { useSyncExternalStore } from 'react';

export const PAGES = ['discuter', 'comparer', 'charge', 'memoire', 'modeles', 'concepts'] as const;
export type PageId = (typeof PAGES)[number];

export interface Route {
  page: PageId;
  /** Partie après la page, par exemple l'expérience à ouvrir dans Comparer. */
  detail: string | null;
}

export function parseRoute(hash: string): Route {
  const [page, detail] = hash.replace(/^#\/?/, '').split('/');
  return { page: PAGES.find((id) => id === page) ?? 'discuter', detail: detail ?? null };
}

export const hrefOf = (page: PageId, detail?: string): string => `#/${page}${detail ? `/${detail}` : ''}`;

function subscribe(listener: () => void): () => void {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

export function useRoute(): Route {
  return parseRoute(useSyncExternalStore(subscribe, () => window.location.hash));
}
