import type { CatalogResponse } from '@lab/shared';
import {
  Boxes,
  Gauge,
  GitCompareArrows,
  Lightbulb,
  MemoryStick,
  MessageSquare,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { ErrorNote } from './components/controls.tsx';
import { Pipeline } from './components/pipeline.tsx';
import { ThemeButton } from './components/theme-button.tsx';
import { getJson } from './lib/api.ts';
import { LabProvider, useLab } from './lib/lab-context.tsx';
import { hrefOf, PAGES, useRoute, type PageId } from './lib/route.ts';
import { ChatPage } from './pages/chat-page.tsx';
import { ComparePage } from './pages/compare-page.tsx';
import { ConceptsPage } from './pages/concepts-page.tsx';
import { LoadPage } from './pages/load-page.tsx';
import { MemoryPage } from './pages/memory-page.tsx';
import { ModelsPage } from './pages/models-page.tsx';

const NAV: Record<PageId, { label: string; icon: LucideIcon }> = {
  discuter: { label: 'Discuter', icon: MessageSquare },
  comparer: { label: 'Comparer', icon: GitCompareArrows },
  charge: { label: 'Charge', icon: Gauge },
  memoire: { label: 'Mémoire', icon: MemoryStick },
  modeles: { label: 'Modèles', icon: Boxes },
  concepts: { label: 'Concepts', icon: Lightbulb },
};

export function App() {
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    getJson<CatalogResponse>('/api/catalog', abort.signal)
      .then((loaded) => {
        setCatalog(loaded);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => abort.abort();
  }, [attempt]);

  if (!catalog) {
    return (
      <main className="boot">
        {error ? (
          <>
            <ErrorNote message={error} />
            <button type="button" className="button" onClick={() => setAttempt(attempt + 1)}>
              Réessayer
            </button>
          </>
        ) : (
          <p role="status">Connexion au serveur…</p>
        )}
      </main>
    );
  }
  return (
    <LabProvider catalog={catalog}>
      <Shell />
    </LabProvider>
  );
}

function Shell() {
  const { catalog } = useLab();
  const { page, detail } = useRoute();
  const [visited, setVisited] = useState<ReadonlySet<PageId>>(new Set([page]));
  if (!visited.has(page)) setVisited(new Set([...visited, page]));

  const content: Record<PageId, ReactNode> = {
    discuter: <ChatPage />,
    comparer: <ComparePage experimentId={detail} />,
    charge: <LoadPage />,
    memoire: <MemoryPage />,
    modeles: <ModelsPage />,
    concepts: <ConceptsPage />,
  };

  return (
    <div className="shell">
      <a
        className="skip"
        href="#contenu"
        onClick={(event) => {
          // L'ancre écraserait la route, elle aussi portée par le hash.
          event.preventDefault();
          document.getElementById('contenu')?.focus();
        }}
      >
        Aller au contenu
      </a>
      <nav className="sidebar" aria-label="Pages">
        <p className="wordmark">
          <span className="engine-dot engine-vllm" aria-hidden="true" />
          <span className="engine-dot engine-ollama" aria-hidden="true" />
          Local LLM Lab
        </p>
        <ul>
          {PAGES.map((id) => {
            const { label, icon: Icon } = NAV[id];
            return (
              <li key={id}>
                <a href={hrefOf(id)} aria-current={id === page ? 'page' : undefined}>
                  <Icon aria-hidden="true" />
                  {label}
                </a>
              </li>
            );
          })}
        </ul>
        <p className="machine">
          {catalog.hardware.chip}
          <span className="num">
            Bande passante : {Math.round(catalog.hardware.bandwidthBytesPerSecond / 1e9)} Go/s
          </span>
        </p>
      </nav>
      <div className="stage">
        {catalog.simulated ? (
          <p className="banner" role="status">
            Moteurs simulés : les réponses et les mesures ne viennent pas d’un vrai modèle.
          </p>
        ) : null}
        <div className="topbar">
          <Pipeline />
          <ThemeButton />
        </div>
        <main id="contenu" tabIndex={-1}>
          {/* Une page visitée reste montée : changer d'onglet ne coupe ni une réponse ni un test de charge. */}
          {PAGES.filter((id) => visited.has(id)).map((id) => (
            <div key={id} className="page-slot" hidden={id !== page}>
              {content[id]}
            </div>
          ))}
        </main>
      </div>
    </div>
  );
}
