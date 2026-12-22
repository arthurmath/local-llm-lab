import { DEFAULT_ENGINE_SETTINGS } from '@lab/shared';
import { describe, expect, it } from 'vitest';
import { EngineSession } from '../../src/entities/engine.entity.ts';
import { GenerationTrace } from '../../src/entities/generation.entity.ts';
import { MODELS } from '../../src/models/index.ts';
import { summarizeWave } from '../../src/services/benchmark.service.ts';
import { TelemetryService } from '../../src/services/telemetry.service.ts';
import { BANDWIDTH, catalog, OLLAMA_GLM, OLLAMA_MINISTRAL, VLLM_MINISTRAL, VLLM_QWEN } from '../helpers.ts';

describe('EngineSession', () => {
  it('ne sert une requête que si le modèle et tous les réglages sont ceux chargés', () => {
    const session = new EngineSession();
    session.start('a', DEFAULT_ENGINE_SETTINGS);
    expect(session.serves('a', DEFAULT_ENGINE_SETTINGS)).toBe(false);
    session.ready(1200);
    expect(session.serves('a', { ...DEFAULT_ENGINE_SETTINGS })).toBe(true);
    expect(session.serves('b', DEFAULT_ENGINE_SETTINGS)).toBe(false);
    expect(session.serves('a', { ...DEFAULT_ENGINE_SETTINGS, contextTokens: 512 })).toBe(false);
  });

  it('refuse une transition impossible', () => {
    expect(() => new EngineSession().ready(1)).toThrow('idle vers ready');
  });
});

describe('GenerationTrace', () => {
  it('exclut le premier token du débit, puisqu’il est compté dans le TTFT', () => {
    const trace = new GenerationTrace(1000);
    for (const time of [1500, 1600, 1700, 1800]) trace.token('answer', time);
    trace.usage({ promptTokens: 50, cachedPromptTokens: 0, outputTokens: 4, finishReason: 'stop' });
    trace.end(1810);
    expect(trace.metrics(20)).toMatchObject({
      ttftMs: 500,
      totalMs: 810,
      decodeTokensPerSecond: 10,
      prefillTokensPerSecond: 100,
      interTokenP50Ms: 100,
      theoreticalTokensPerSecond: 20,
    });
  });

  it('additionne les deux morceaux d’une réflexion coupée', () => {
    const trace = new GenerationTrace(0);
    trace.token('thinking', 10);
    trace.token('answer', 20);
    trace.usage({ promptTokens: 0, cachedPromptTokens: 0, outputTokens: 100, finishReason: 'budget' });
    trace.usage({ promptTokens: 160, cachedPromptTokens: 128, outputTokens: 7, finishReason: 'stop' });
    expect(trace.metrics(1)).toMatchObject({
      promptTokens: 60,
      cachedPromptTokens: 0,
      outputTokens: 107,
      thinkingTokens: 1,
      finishReason: 'stop',
    });
  });

  it('reste lisible quand rien n’est arrivé', () => {
    const trace = new GenerationTrace(0);
    trace.end(300);
    expect(trace.metrics(1)).toMatchObject({
      outputTokens: 0,
      decodeTokensPerSecond: null,
      interTokenP95Ms: null,
    });
  });
});

describe('ServableModel', () => {
  it('refuse les images là où le moteur ne les lit pas', () => {
    const withImage = { thinking: 'off', hasImages: true } as const;
    expect(() => catalog.servable(VLLM_MINISTRAL).assertSupports(withImage)).toThrow(
      "n'accepte pas les images",
    );
    expect(() => catalog.servable(OLLAMA_MINISTRAL).assertSupports(withImage)).not.toThrow();
    expect(() => catalog.servable(VLLM_QWEN).assertSupports(withImage)).not.toThrow();
  });

  it('refuse la réflexion à un modèle qui n’en a pas', () => {
    expect(() =>
      catalog.servable(VLLM_MINISTRAL).assertSupports({ thinking: 'low', hasImages: false }),
    ).toThrow('réflexion');
  });

  it('prédit que le MoE va plus vite que le dense, malgré plus de paramètres', () => {
    const speed = (id: string) =>
      catalog.servable(id).theoreticalTokensPerSecond(BANDWIDTH, DEFAULT_ENGINE_SETTINGS, 500);
    expect(speed(OLLAMA_GLM)).toBeGreaterThan(2 * speed(OLLAMA_MINISTRAL));
  });

  it('plafonne le débit théorique au nombre de places du moteur', () => {
    const at = (concurrency: number) =>
      catalog
        .servable(OLLAMA_MINISTRAL)
        .theoreticalTokensPerSecond(
          BANDWIDTH,
          { ...DEFAULT_ENGINE_SETTINGS, maxParallel: 4 },
          500,
          concurrency,
        );
    expect(at(32)).toBe(at(4));
  });
});

describe('catalogue', () => {
  const builds = MODELS.flatMap(({ card }) => card.builds);

  it('propose trois modèles de trois éditeurs, dont un autre que Ministral lit les images', () => {
    expect(new Set(MODELS.map(({ card }) => card.publisher)).size).toBe(3);
    const vision = MODELS.filter(({ card }) => card.builds.some((build) => build.vision)).map(
      ({ card }) => card.id,
    );
    expect(vision).toContain('qwen3.5-9b');
  });

  it('sert Ministral sur les deux moteurs', () => {
    const engines = builds.filter(({ id }) => id.startsWith('ministral')).map(({ engine }) => engine);
    expect(new Set(engines)).toEqual(new Set(['vllm', 'ollama']));
  });

  it('a des identifiants uniques et des liens Hugging Face', () => {
    expect(new Set(builds.map(({ id }) => id)).size).toBe(builds.length);
    for (const { card } of MODELS)
      expect(card.huggingFaceUrl).toMatch(/^https:\/\/huggingface\.co\/[^/]+\/[^/]+$/);
  });

  it('sait reprendre une réflexion coupée pour chaque modèle Ollama qui réfléchit', () => {
    for (const model of MODELS) {
      const thinksOnOllama =
        model.card.thinkingLevels.length > 1 && model.card.builds.some(({ engine }) => engine === 'ollama');
      if (thinksOnOllama) expect(model.renderResumedPrompt).toBeDefined();
    }
  });
});

describe('summarizeWave', () => {
  const trace = (
    index: number,
    firstTokenMs: number | null,
    endMs: number,
    tokens: number,
    error: string | null = null,
  ) => ({
    index,
    startMs: 0,
    firstTokenMs,
    endMs,
    tokens,
    error,
  });

  it('mesure le débit total sur la durée de la vague, et la vitesse de chaque requête', () => {
    const result = summarizeWave([trace(0, 100, 1100, 11), trace(1, 1000, 2000, 11)], 2, 40);
    expect(result).toMatchObject({ wallMs: 2000, outputTokens: 22, failed: 0, totalTokensPerSecond: 11 });
    expect(result.perRequestTokensPerSecond?.mean).toBeCloseTo(10);
    expect(result.ttftMs?.max).toBe(1000);
  });

  it('écarte les requêtes en échec des statistiques, mais les compte', () => {
    const result = summarizeWave([trace(0, 100, 1100, 11), trace(1, null, 50, 0, 'refusée')], 2, 40);
    expect(result).toMatchObject({ failed: 1, outputTokens: 11 });
    expect(result.latencyMs?.count).toBe(1);
  });
});

describe('TelemetryService', () => {
  it('calcule le p95 par modèle, sur les 200 dernières réponses', () => {
    const telemetry = new TelemetryService();
    const metrics = new GenerationTrace(0).metrics(1);
    for (let i = 1; i <= 250; i += 1) telemetry.record('a', { ...metrics, totalMs: i });
    const other = telemetry.record('b', { ...metrics, totalMs: 5 });
    const latency = telemetry.record('a', { ...metrics, totalMs: 251 });
    expect(other?.totalMs).toMatchObject({ count: 1, p95: 5 });
    expect(latency?.totalMs.count).toBe(200);
    expect(latency?.totalMs.max).toBe(251);
  });
});
