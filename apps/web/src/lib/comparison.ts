import { mean, type CatalogResponse, type ChatRequest, type GenerationMetrics } from '@lab/shared';
import type { Variant } from '../data/experiments.ts';
import { formatGb, formatMs, formatNumber, formatRate } from './format.ts';
import type { Generation } from './generation.ts';
import { defaultSampling, defaultSettings, findBuild } from './preferences.ts';

export interface SideResult {
  generations: Generation[];
  gpuMemoryBytes: number | null;
}

export interface CompareRow {
  label: string;
  a: string;
  b: string;
  change: string;
}

/** Requête d'un côté du duel. Elle part des réglages conseillés, pas de ceux de Discuter, pour rester reproductible. */
export function requestFor(
  catalog: CatalogResponse,
  variant: Variant,
  prompt: string,
  document: string | undefined,
): ChatRequest {
  const choice = findBuild(catalog, variant.buildId);
  if (!choice) throw new Error(`Format inconnu : ${variant.buildId}`);
  return {
    buildId: variant.buildId,
    settings: { ...defaultSettings(choice.build), ...variant.settings },
    sampling: { ...defaultSampling(choice.model), ...variant.sampling },
    thinking: variant.thinking,
    topLogprobs: 0,
    ...(document === undefined ? {} : { systemPrompt: document }),
    messages: [{ role: 'user', content: prompt }],
  };
}

/** « 2,4 × plus » plutôt qu'un pourcentage : les écarts vont de 1 à 50. */
export function formatChange(a: number | null, b: number | null): string {
  if (a === null || b === null || a <= 0 || b <= 0) return '';
  const factor = Math.max(a, b) / Math.min(a, b);
  // En dessous, l'arrondi afficherait « 1,0 × plus ».
  if (factor < 1.05) return 'identique';
  return `${formatNumber(factor, 1)} × ${b > a ? 'plus' : 'moins'}`;
}

export function compareRows(a: SideResult, b: SideResult): CompareRow[] {
  const average = (side: SideResult, pick: (metrics: GenerationMetrics) => number | null) =>
    mean(
      side.generations.flatMap(({ metrics }) => {
        const value = metrics ? pick(metrics) : null;
        return value === null ? [] : [value];
      }),
    );
  const row = (
    label: string,
    left: number | null,
    right: number | null,
    format: (v: number | null) => string,
  ) => ({
    label,
    a: format(left),
    b: format(right),
    change: formatChange(left, right),
  });
  const metric = (
    label: string,
    pick: (m: GenerationMetrics) => number | null,
    format: (v: number | null) => string,
  ) => row(label, average(a, pick), average(b, pick), format);
  const count = (value: number | null) => formatNumber(value);
  const rate = (value: number | null) => (value === null ? formatRate(value) : `${formatRate(value)} tok/s`);

  const rows = [
    metric('TTFT', (m) => m.ttftMs, formatMs),
    metric('Débit réel', (m) => m.decodeTokensPerSecond, rate),
    metric('Débit théorique', (m) => m.theoreticalTokensPerSecond, rate),
    metric('Durée totale', (m) => m.totalMs, formatMs),
    metric('Tokens générés', (m) => m.outputTokens, count),
    metric('Dont réflexion', (m) => m.thinkingTokens, count),
    metric('Prompt relu du cache', (m) => m.cachedPromptTokens, count),
    row('Mémoire GPU', a.gpuMemoryBytes, b.gpuMemoryBytes, formatGb),
  ];
  // Une ligne à zéro des deux côtés n'apprend rien.
  return rows.filter((r) => !(r.a === '0' && (r.b === '0' || b.generations.length === 0)));
}
