import type { CatalogResponse, GenerationMetrics } from '@lab/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXPERIMENTS, type Experiment } from '../../src/data/experiments.ts';
import type { Generation } from '../../src/lib/generation.ts';
import {
  comparisonKey,
  parseComparison,
  readComparison,
  referenceComparison,
  storeComparison,
  toSavedComparison,
  type SavedComparison,
} from '../../src/lib/saved-comparison.ts';

const catalog = { models: [{ builds: [{ id: 'm.a' }, { id: 'm.b' }] }], simulated: false } as CatalogResponse;

const metrics: GenerationMetrics = {
  promptTokens: 5,
  cachedPromptTokens: 0,
  outputTokens: 1,
  thinkingTokens: 0,
  ttftMs: 100,
  totalMs: 200,
  decodeTokensPerSecond: null,
  prefillTokensPerSecond: null,
  theoreticalTokensPerSecond: 20,
  interTokenP50Ms: null,
  interTokenP95Ms: null,
  finishReason: 'stop',
};
const generation: Generation = {
  phase: 'done',
  tokens: [{ kind: 'answer', text: 'Bleu' }],
  metrics,
  session: null,
  cutAt: null,
  error: null,
};
const side = (change: Partial<Generation> = {}) => ({
  generations: [{ ...generation, ...change }],
  gpuMemoryBytes: 9e9,
});
const trial = {
  finishedAt: '2026-12-23T19:00:00.000Z',
  chip: 'Apple M5',
  prompt: 'Pourquoi ?',
  variants: {
    a: { label: 'A', buildId: 'm.a', thinking: 'off', sampling: { temperature: 0 } },
    b: { label: 'B', buildId: 'm.b', thinking: 'off' },
  } satisfies SavedComparison['variants'],
};

function savedTrial(): SavedComparison {
  const saved = toSavedComparison({ ...trial, results: { a: side(), b: side() } });
  if (!saved) throw new Error('Essai complet refusé.');
  return saved;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('essais enregistrés', () => {
  it('relit à l’identique ce qui a été enregistré', () => {
    const saved = savedTrial();
    expect(saved).toEqual({ ...trial, results: { a: side(), b: side() } });
    expect(parseComparison(catalog, JSON.stringify(saved))).toEqual(saved);
  });

  it('ne garde pas une comparaison incomplète', () => {
    const stopped = side({ phase: 'stopped', metrics: null });
    expect(toSavedComparison({ ...trial, results: { a: side(), b: stopped } })).toBeNull();
    const absent = { generations: [], gpuMemoryBytes: null };
    expect(toSavedComparison({ ...trial, results: { a: side(), b: absent } })).toBeNull();
  });

  it('ignore un enregistrement abîmé ou un format retiré du catalogue', () => {
    expect(parseComparison(catalog, null)).toBeNull();
    expect(parseComparison(catalog, '{"prompt":')).toBeNull();
    expect(parseComparison(catalog, '{"prompt":"x"}')).toBeNull();
    const without = { ...catalog, models: [] };
    expect(parseComparison(without, JSON.stringify(savedTrial()))).toBeNull();
  });

  it('sépare les essais simulés des vrais', () => {
    expect(comparisonKey('moteurs', true)).not.toBe(comparisonKey('moteurs', false));
  });

  it('signale un stockage refusé sans planter', () => {
    const refuse = () => {
      throw new Error('refusé');
    };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse });
    vi.spyOn(console, 'warn').mockReturnValue();
    expect(storeComparison(catalog, 'moteurs', savedTrial())).toBe(false);
    expect(readComparison(catalog, 'moteurs')).toBeNull();
  });
});

describe('essais de référence', () => {
  it.each(EXPERIMENTS)('correspond à l’expérience $id telle qu’elle est définie', (experiment) => {
    const reference = referenceComparison(experiment);
    // En cas d'échec : l'expérience a changé, relancer `npm run record:comparisons`.
    expect(reference).not.toBeNull();
    for (const { generations } of Object.values(reference?.results ?? {})) {
      expect(generations).toHaveLength(experiment.repeats ?? 1);
    }
  });

  it('écarte une référence dont l’expérience a changé', () => {
    const [first] = EXPERIMENTS;
    if (!first) throw new Error('Aucune expérience.');
    const change = (next: Partial<Experiment>) => referenceComparison({ ...first, ...next });
    expect(change({ prompt: 'Autre question' })).toBeNull();
    expect(change({ a: { ...first.a, thinking: 'low' } })).toBeNull();
  });
});
