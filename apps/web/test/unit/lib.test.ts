import {
  DEFAULT_ENGINE_SETTINGS,
  type BenchmarkRun,
  type CatalogResponse,
  type ChatEvent,
  type GenerationMetrics,
  type ModelCard,
} from '@lab/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONCEPTS } from '../../src/data/concepts.ts';
import { EXPERIMENTS } from '../../src/data/experiments.ts';
import recorded from '../../src/data/recorded-tokens.json';
import { getJson, readLines } from '../../src/lib/api.ts';
import {
  applyBenchmarkEvent,
  contextFor,
  defaultComparison,
  NEW_BENCHMARK,
} from '../../src/lib/benchmark.ts';
import { compareRows, formatChange, requestFor } from '../../src/lib/comparison.ts';
import { historyOf, type Turn } from '../../src/lib/conversation.ts';
import {
  formatBytes,
  formatMs,
  formatMsTick,
  formatNumber,
  formatRate,
  visibleToken,
} from '../../src/lib/format.ts';
import {
  applyEvents,
  NEW_GENERATION,
  runGeneration,
  textOf,
  type Generation,
} from '../../src/lib/generation.ts';
import { defaultSettings, initialPreferences } from '../../src/lib/preferences.ts';
import { parseRoute } from '../../src/lib/route.ts';
import { niceTicks } from '../../src/lib/scale.ts';

const plain = (text: string) => text.replaceAll(/[\u202f\u00a0]/g, ' ');
const streamOf = (...chunks: (string | Uint8Array)[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks)
        controller.enqueue(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk);
      controller.close();
    },
  });
const answered = (text: string): Generation => ({
  ...NEW_GENERATION,
  phase: 'done',
  tokens: [{ kind: 'answer', text }],
});

const model = {
  id: 'm',
  sampling: { temperature: 0.7, topP: 0.8, topK: 20, minP: 0 },
  builds: [
    { id: 'm.a', engine: 'vllm' },
    { id: 'm.b', engine: 'ollama', settings: { maxParallel: 1 } },
  ],
} as ModelCard;
const catalog = {
  models: [model],
  installedBuilds: ['m.b'],
  defaultSystemPrompt: 'Système',
} as CatalogResponse;

afterEach(() => vi.unstubAllGlobals());

describe('readLines', () => {
  it('recolle les lignes et les caractères coupés entre deux paquets', async () => {
    const accent = new TextEncoder().encode('é');
    const stream = streamOf('{"a":', '1}\n{"b":"', accent.slice(0, 1), accent.slice(1), '"}\n\n{"c":3}');
    const lines: string[] = [];
    for await (const line of readLines(stream)) lines.push(line);
    expect(lines).toEqual(['{"a":1}', '{"b":"é"}', '{"c":3}']);
  });
});

describe('erreurs du serveur', () => {
  it('reprend le message de l’API, sinon donne le code HTTP', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('{"message":"Port pris"}', { status: 409 })));
    await expect(getJson('/x')).rejects.toThrow('Port pris');
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('<html>', { status: 502 })));
    await expect(getJson('/x')).rejects.toThrow('502');
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed')));
    await expect(getJson('/x')).rejects.toThrow('npm start');
  });
});

describe('génération', () => {
  const events: ChatEvent[] = [
    { type: 'engine', status: { phase: 'ready', buildId: 'm.b', settings: null, loadMs: 1, message: null } },
    { type: 'token', kind: 'thinking', text: 'hum' },
    { type: 'budget', tokens: 1 },
    { type: 'token', kind: 'answer', text: 'oui' },
  ];

  it('suit les phases et sépare réflexion et réponse', () => {
    expect(applyEvents(NEW_GENERATION, events.slice(0, 1)).phase).toBe('waiting');
    const state = applyEvents(NEW_GENERATION, events);
    expect(state).toMatchObject({ phase: 'streaming', cutAt: 1 });
    expect([textOf(state, 'thinking'), textOf(state, 'answer')]).toEqual(['hum', 'oui']);
    expect(NEW_GENERATION.tokens).toEqual([]);
  });

  const request = requestFor(catalog, { label: '', buildId: 'm.b', thinking: 'off' }, 'Salut', undefined);
  const answerWith = (list: unknown[]) =>
    vi.stubGlobal('fetch', () =>
      Promise.resolve(new Response(list.map((e) => JSON.stringify(e)).join('\n'))),
    );

  it('va au bout d’un flux complet', async () => {
    answerWith([...events, { type: 'done', metrics: { outputTokens: 2 }, session: null }]);
    const seen: string[] = [];
    const final = await runGeneration(request, new AbortController().signal, (g) => seen.push(g.phase));
    expect(final).toMatchObject({ phase: 'done', metrics: { outputTokens: 2 } });
    expect(seen[0]).toBe('loading');
    expect(seen.at(-1)).toBe('done');
  });

  it('garde le texte reçu et signale un flux interrompu', async () => {
    answerWith(events);
    const final = await runGeneration(request, new AbortController().signal, () => undefined);
    expect(final).toMatchObject({ phase: 'error', error: expect.stringContaining('interrompu') as string });
    expect(textOf(final, 'answer')).toBe('oui');
  });

  it('distingue un arrêt voulu d’une erreur', async () => {
    const abort = new AbortController();
    vi.stubGlobal('fetch', () => {
      abort.abort();
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    });
    const final = await runGeneration(request, abort.signal, () => undefined);
    expect(final).toMatchObject({ phase: 'stopped', error: null });
  });
});

describe('historyOf', () => {
  const turn = (text: string, generation: Generation, images: string[] = []) =>
    ({ text, images, generation }) as Turn;

  it('omet les échanges sans réponse et les images d’un modèle qui ne voit pas', () => {
    const turns = [turn('un', answered('réponse'), ['img']), turn('deux', NEW_GENERATION)];
    expect(historyOf(turns, { text: 'trois', images: [] }, false)).toEqual([
      { role: 'user', content: 'un' },
      { role: 'assistant', content: 'réponse' },
      { role: 'user', content: 'trois' },
    ]);
    expect(historyOf(turns, { text: 'trois', images: ['x'] }, true)[0]).toHaveProperty('images', ['img']);
  });
});

describe('préférences', () => {
  it('part du premier format installé et des réglages conseillés', () => {
    expect(initialPreferences(catalog, null)).toMatchObject({ buildId: 'm.b', systemPrompt: 'Système' });
    const [, ollama] = model.builds;
    if (!ollama) throw new Error('Format absent du jeu de test.');
    expect(defaultSettings(ollama)).toEqual({ ...DEFAULT_ENGINE_SETTINGS, maxParallel: 1 });
  });

  it('ignore un enregistrement abîmé ou un format désinstallé', () => {
    const stored = { ...initialPreferences(catalog, null), systemPrompt: 'Le mien' };
    expect(initialPreferences(catalog, JSON.stringify(stored)).systemPrompt).toBe('Le mien');
    expect(initialPreferences(catalog, JSON.stringify({ ...stored, buildId: 'm.a' })).systemPrompt).toBe(
      'Système',
    );
    expect(initialPreferences(catalog, '{"buildId":').buildId).toBe('m.b');
    expect(initialPreferences(catalog, '{"buildId":3}').buildId).toBe('m.b');
  });
});

describe('comparaison', () => {
  const side = (ttftMs: number, gpuMemoryBytes: number) => ({
    generations: [ttftMs, ttftMs * 3].map((value) => ({
      ...answered(''),
      metrics: { ttftMs: value, decodeTokensPerSecond: null, outputTokens: 5 } as GenerationMetrics,
    })),
    gpuMemoryBytes,
  });

  it('écrit les écarts en facteurs', () => {
    expect(plain(formatChange(100, 250))).toBe('2,5 × plus');
    expect(plain(formatChange(250, 100))).toBe('2,5 × moins');
    expect(formatChange(100, 101)).toBe('identique');
    expect(formatChange(8.1, 8.5)).toBe('identique');
    expect(formatChange(null, 1)).toBe('');
    expect(formatChange(0, 1)).toBe('');
  });

  it('moyenne les tirages de chaque côté', () => {
    const [ttft] = compareRows(side(100, 9e9), side(50, 12e9));
    expect(ttft).toMatchObject({ label: 'TTFT', change: expect.stringContaining('2,0') as string });
    expect(plain(ttft?.a ?? '')).toBe('200 ms');
  });

  it('n’emploie que des formats du catalogue, avec des niveaux de réflexion valides', async () => {
    const { MODELS } = await import('../../../server/src/models/index.ts');
    const cards = MODELS.map(({ card }) => card);
    for (const { a, b } of EXPERIMENTS) {
      for (const variant of [a, b]) {
        const card = cards.find(({ builds }) => builds.some(({ id }) => id === variant.buildId));
        expect(card?.thinkingLevels).toContain(variant.thinking);
      }
    }
  });
});

describe('liens internes', () => {
  it('mènent à une page et à une expérience qui existent', () => {
    for (const { link } of CONCEPTS) {
      const { page, detail } = parseRoute(link.href);
      expect(link.href).toContain(page);
      if (page === 'comparer') expect(EXPERIMENTS.map(({ id }) => id)).toContain(detail);
    }
    expect(parseRoute('#/nimporte')).toEqual({ page: 'discuter', detail: null });
  });
});

describe('test de charge', () => {
  it('choisit le plus petit contexte qui contient la requête', () => {
    expect(contextFor(64, 64)).toBe(512);
    expect(contextFor(512, 256)).toBe(1024);
  });

  it('affiche par défaut le dernier essai de chaque moteur, sur le même modèle si possible', () => {
    const catalog = {
      models: ['a', 'b'].map((id) => ({
        id,
        builds: ['vllm', 'ollama'].map((engine) => ({ id: `${id}.${engine}`, engine })),
      })),
    } as unknown as CatalogResponse;
    const idsOf = (...buildIds: string[]) =>
      defaultComparison(
        catalog,
        buildIds.map((buildId, index) => ({ id: String(index), buildId }) as BenchmarkRun),
      ).map(({ id }) => id);
    expect(idsOf()).toEqual([]);
    expect(idsOf('a.vllm', 'a.vllm')).toEqual(['0']);
    expect(idsOf('a.vllm', 'a.vllm', 'b.ollama', 'a.ollama', 'a.ollama')).toEqual(['0', '3']);
    expect(idsOf('a.ollama', 'b.vllm')).toEqual(['0', '1']);
    expect(idsOf('retiré', 'a.vllm')).toEqual(['0']);
  });

  it('empile les paliers terminés', () => {
    const result = { concurrency: 1, traces: [] } as never;
    const state = [
      { type: 'level-start', concurrency: 1 } as const,
      { type: 'level-done', result } as const,
      { type: 'error', message: 'coupé' } as const,
    ].reduce(applyBenchmarkEvent, NEW_BENCHMARK);
    expect(state).toMatchObject({ phase: 'error', error: 'coupé', levels: [result] });
  });
});

describe('affichage', () => {
  it('formate en français, sans inventer de valeur', () => {
    expect(plain(formatNumber(1234.5, 1))).toBe('1 234,5');
    expect(formatNumber(null)).toBe('n. d.');
    expect(plain(formatMs(840))).toBe('840 ms');
    expect(plain(formatMs(1234))).toBe('1,23 s');
    expect(formatRate(15.56)).toBe('15,6');
    expect(formatRate(157.2)).toBe('157');
    expect(plain(formatBytes(163_840))).toBe('164 Ko');
    expect([0, 500, 2500].map((v) => plain(formatMsTick(v)))).toEqual(['0', '500 ms', '2,5 s']);
    expect(visibleToken(' mot\n')).toBe('␣mot↵');
  });

  it('gradue les axes en nombres ronds qui couvrent le maximum', () => {
    expect(niceTicks(199.9)).toEqual([0, 50, 100, 150, 200]);
    expect(niceTicks(0.3)).toEqual([0, 0.1, 0.2, 0.3]);
    expect(niceTicks(0)).toEqual([0, 1]);
    for (const max of [1, 7, 33, 640, 21.3]) expect(niceTicks(max).at(-1)).toBeGreaterThanOrEqual(max);
  });

  it('embarque de vraies probabilités, au plus 100 % par token', () => {
    for (const { alternatives } of recorded.tokens) {
      expect(alternatives.reduce((sum, { logprob }) => sum + Math.exp(logprob), 0)).toBeLessThanOrEqual(
        1.001,
      );
    }
  });
});
