import { engineSettingsSchema, samplingSchema, type CatalogResponse } from '@lab/shared';
import { z } from 'zod';
import recorded from '../data/recorded-comparisons.json';
import type { Experiment, Variant } from '../data/experiments.ts';
import { findBuild } from './preferences.ts';

const variantSchema = z.object({
  label: z.string(),
  buildId: z.string(),
  thinking: z.enum(['off', 'low', 'medium', 'high']),
  // `exactOptional` : une clé présente mais indéfinie écraserait le réglage conseillé.
  settings: z.object(engineSettingsSchema.shape).partial().transform(withoutUndefined).exactOptional(),
  sampling: z.object(samplingSchema.shape).partial().transform(withoutUndefined).exactOptional(),
});

const metricsSchema = z.object({
  promptTokens: z.number(),
  cachedPromptTokens: z.number(),
  outputTokens: z.number(),
  thinkingTokens: z.number(),
  ttftMs: z.number(),
  totalMs: z.number(),
  decodeTokensPerSecond: z.number().nullable(),
  prefillTokensPerSecond: z.number().nullable(),
  theoreticalTokensPerSecond: z.number(),
  interTokenP50Ms: z.number().nullable(),
  interTokenP95Ms: z.number().nullable(),
  finishReason: z.string(),
});

const sideSchema = z.object({
  generations: z
    .array(
      z.object({
        // Seule une comparaison menée à son terme est gardée.
        phase: z.literal('done'),
        tokens: z.array(z.object({ kind: z.enum(['thinking', 'answer']), text: z.string() })),
        metrics: metricsSchema,
        session: z.null(),
        cutAt: z.number().nullable(),
        error: z.null(),
      }),
    )
    .min(1),
  gpuMemoryBytes: z.number().nullable(),
});

const savedComparisonSchema = z.object({
  finishedAt: z.iso.datetime(),
  chip: z.string(),
  prompt: z.string(),
  variants: z.object({ a: variantSchema, b: variantSchema }),
  results: z.object({ a: sideSchema, b: sideSchema }),
});
export type SavedComparison = z.infer<typeof savedComparisonSchema>;

type Defined<T> = { [K in keyof T]?: Exclude<T[K], undefined> };
function withoutUndefined<T extends object>(value: T): Defined<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Defined<T>;
}

/** Essais livrés avec l'app, mesurés par `npm run record:comparisons`. */
const REFERENCES = z.record(z.string(), savedComparisonSchema).parse(recorded);

/** `null` si l'expérience a changé depuis la mesure : la référence ne répondrait plus à la question posée. */
export function referenceComparison({ id, prompt, a, b }: Experiment): SavedComparison | null {
  const reference = REFERENCES[id];
  if (reference?.prompt !== prompt) return null;
  // Repasser par le schéma met les clés dans le même ordre des deux côtés.
  const normalized = (variant: Variant) => JSON.stringify(variantSchema.parse(variant));
  const { variants } = reference;
  return normalized(variants.a) === normalized(a) && normalized(variants.b) === normalized(b)
    ? reference
    : null;
}

/** Les moteurs simulés ont leur propre clé : leurs mesures ne doivent pas passer pour de vraies. */
export const comparisonKey = (experimentId: string, simulated: boolean): string =>
  `local-llm-lab.comparison.v1.${simulated ? 'simulated.' : ''}${experimentId}`;

export function parseComparison(catalog: CatalogResponse, stored: string | null): SavedComparison | null {
  if (!stored) return null;
  try {
    const parsed = savedComparisonSchema.safeParse(JSON.parse(stored));
    if (!parsed.success) return null;
    const { a, b } = parsed.data.variants;
    // Un format retiré du catalogue ne peut plus être affiché ni relancé.
    return [a, b].every(({ buildId }) => findBuild(catalog, buildId)) ? parsed.data : null;
  } catch {
    // Enregistrement illisible : l'essai de référence prend le relais, le prochain essai le remplacera.
    return null;
  }
}

export function readComparison(catalog: CatalogResponse, experimentId: string): SavedComparison | null {
  try {
    return parseComparison(catalog, localStorage.getItem(comparisonKey(experimentId, catalog.simulated)));
  } catch (error) {
    console.warn('Lecture du dernier essai impossible', error);
    return null;
  }
}

/** Rend `false` si le navigateur refuse l'écriture, pour que la page puisse le dire. */
export function storeComparison(
  catalog: CatalogResponse,
  experimentId: string,
  comparison: SavedComparison,
): boolean {
  try {
    localStorage.setItem(comparisonKey(experimentId, catalog.simulated), JSON.stringify(comparison));
    return true;
  } catch (error) {
    console.warn('Enregistrement de l’essai impossible', error);
    return false;
  }
}

export function forgetComparison(catalog: CatalogResponse, experimentId: string): void {
  try {
    localStorage.removeItem(comparisonKey(experimentId, catalog.simulated));
  } catch (error) {
    console.warn('Suppression du dernier essai impossible', error);
  }
}

/** `null` si un côté n'est pas allé au bout. Retire ce que Comparer n'affiche pas. */
export function toSavedComparison(comparison: {
  [K in keyof SavedComparison]: K extends 'results' ? unknown : SavedComparison[K];
}): SavedComparison | null {
  const parsed = savedComparisonSchema.safeParse(comparison);
  return parsed.success ? parsed.data : null;
}
