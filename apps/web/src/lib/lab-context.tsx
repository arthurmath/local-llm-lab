import type {
  CatalogResponse,
  EngineSettings,
  LiveSnapshot,
  ModelBuild,
  ModelCard,
  Sampling,
} from '@lab/shared';
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react';
import { streamEvents } from './api.ts';
import {
  defaultSampling,
  defaultSettings,
  findBuild,
  initialPreferences,
  readStoredPreferences,
  storePreferences,
  type Preferences,
} from './preferences.ts';

const RECONNECT_MS = 2000;

export interface Lab {
  catalog: CatalogResponse;
  live: LiveSnapshot | null;
  offline: boolean;
  preferences: Preferences;
  /** Le modèle et le format choisis dans Discuter, repris par défaut sur les autres pages. */
  model: ModelCard;
  build: ModelBuild;
  update: (change: Partial<Preferences>) => void;
  settingsOf: (build: ModelBuild) => EngineSettings;
  samplingOf: (model: ModelCard) => Sampling;
  setSettings: (build: ModelBuild, change: Partial<EngineSettings>) => void;
  setSampling: (model: ModelCard, change: Partial<Sampling>) => void;
  isInstalled: (build: ModelBuild) => boolean;
}

const LabContext = createContext<Lab | null>(null);

export function useLab(): Lab {
  const lab = use(LabContext);
  if (!lab) throw new Error('useLab doit être appelé sous LabProvider.');
  return lab;
}

export function LabProvider({ catalog, children }: { catalog: CatalogResponse; children: ReactNode }) {
  const [preferences, setPreferences] = useState(() => initialPreferences(catalog, readStoredPreferences()));
  const { live, offline } = useLiveSnapshot();

  useEffect(() => storePreferences(preferences), [preferences]);

  const lab = useMemo<Lab>(() => {
    const choice = findBuild(catalog, preferences.buildId);
    if (!choice) throw new Error('Le catalogue de modèles est vide.');
    const settingsOf = (build: ModelBuild) => preferences.settings[build.id] ?? defaultSettings(build);
    const samplingOf = (model: ModelCard) => preferences.sampling[model.id] ?? defaultSampling(model);
    const update = (change: Partial<Preferences>) =>
      setPreferences((previous) => ({ ...previous, ...change }));
    return {
      catalog,
      live,
      offline,
      preferences,
      ...choice,
      update,
      settingsOf,
      samplingOf,
      setSettings: (build, change) =>
        update({ settings: { ...preferences.settings, [build.id]: { ...settingsOf(build), ...change } } }),
      setSampling: (model, change) =>
        update({ sampling: { ...preferences.sampling, [model.id]: { ...samplingOf(model), ...change } } }),
      isInstalled: (build) => catalog.installedBuilds.includes(build.id),
    };
  }, [catalog, live, offline, preferences]);

  return <LabContext value={lab}>{children}</LabContext>;
}

function useLiveSnapshot(): { live: LiveSnapshot | null; offline: boolean } {
  const [live, setLive] = useState<LiveSnapshot | null>(null);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    const stopped = () => abort.signal.aborted;
    const follow = async () => {
      while (!stopped()) {
        try {
          for await (const snapshot of streamEvents<LiveSnapshot>('/api/live', abort.signal)) {
            setLive(snapshot);
            setOffline(false);
          }
        } catch {
          // Coupure réseau ou arrêt du serveur : l'interface l'affiche et l'on réessaie.
        }
        if (stopped()) return;
        setOffline(true);
        await new Promise((resolve) => setTimeout(resolve, RECONNECT_MS));
      }
    };
    void follow();
    return () => abort.abort();
  }, []);
  return { live, offline };
}
