import {
  DEFAULT_ENGINE_SETTINGS,
  engineSettingsSchema,
  samplingSchema,
  type CatalogResponse,
  type EngineSettings,
  type ModelBuild,
  type ModelCard,
  type Sampling,
} from '@lab/shared';
import { z } from 'zod';

const preferencesSchema = z.object({
  buildId: z.string(),
  settings: z.record(z.string(), engineSettingsSchema),
  sampling: z.record(z.string(), samplingSchema),
  thinking: z.enum(['off', 'low', 'medium', 'high']),
  systemPrompt: z.string(),
  showProbabilities: z.boolean(),
});
export type Preferences = z.infer<typeof preferencesSchema>;

const STORAGE_KEY = 'local-llm-lab.preferences.v1';

export interface BuildChoice {
  model: ModelCard;
  build: ModelBuild;
}

export function findBuild(catalog: CatalogResponse, buildId: string): BuildChoice | null {
  for (const model of catalog.models) {
    const build = model.builds.find((candidate) => candidate.id === buildId);
    if (build) return { model, build };
  }
  return null;
}

export function defaultSettings(build: ModelBuild): EngineSettings {
  return { ...DEFAULT_ENGINE_SETTINGS, ...build.settings };
}

export function defaultSampling(model: ModelCard): Sampling {
  return { ...model.sampling, repeatPenalty: 1, maxTokens: 1024, seed: null };
}

export function initialPreferences(catalog: CatalogResponse, stored: string | null): Preferences {
  const installed = catalog.installedBuilds[0];
  const fallback: Preferences = {
    buildId: installed ?? catalog.models[0]?.builds[0]?.id ?? '',
    settings: {},
    sampling: {},
    thinking: 'off',
    systemPrompt: catalog.defaultSystemPrompt,
    showProbabilities: false,
  };
  if (!stored) return fallback;
  try {
    const parsed = preferencesSchema.safeParse(JSON.parse(stored));
    // Un format retiré du catalogue ou désinstallé ne doit pas rester sélectionné.
    if (parsed.success && catalog.installedBuilds.includes(parsed.data.buildId)) return parsed.data;
  } catch {
    // Préférences illisibles : elles seront réécrites au prochain changement.
  }
  return fallback;
}

export function readStoredPreferences(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function storePreferences(preferences: Preferences): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Stockage refusé (navigation privée) : les réglages vivent alors le temps de l'onglet.
  }
}
