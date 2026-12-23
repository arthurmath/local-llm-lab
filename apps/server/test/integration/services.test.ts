import { DEFAULT_ENGINE_SETTINGS, type BenchmarkRun, type ChatEvent } from '@lab/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { BenchmarkService, type BenchmarkStore } from '../../src/services/benchmark.service.ts';
import { ChatService } from '../../src/services/chat.service.ts';
import type { EngineChunk } from '../../src/services/engine.port.ts';
import { EngineService } from '../../src/services/engine.service.ts';
import { TelemetryService } from '../../src/services/telemetry.service.ts';
import { TokenService } from '../../src/services/token.service.ts';
import {
  BANDWIDTH,
  catalog,
  chatRequest,
  collect,
  GPU_BUDGET,
  OLLAMA_GLM,
  OLLAMA_MINISTRAL,
  ScriptedEngine,
  VLLM_MINISTRAL,
  VLLM_QWEN,
} from '../helpers.ts';

const never = new AbortController().signal;
const settings = DEFAULT_ENGINE_SETTINGS;
let vllm: ScriptedEngine;
let ollama: ScriptedEngine;
let engines: EngineService;

beforeEach(() => {
  vllm = new ScriptedEngine();
  ollama = new ScriptedEngine();
  engines = new EngineService({ vllm, ollama }, catalog, GPU_BUDGET);
});

const usage = (outputTokens: number, promptTokens = 10): EngineChunk => ({
  type: 'usage',
  promptTokens,
  cachedPromptTokens: 0,
  outputTokens,
  finishReason: 'stop',
});
const token = (kind: 'thinking' | 'answer', text: string): EngineChunk => ({ type: 'token', kind, text });

describe('EngineService', () => {
  it('garde le moteur chargé entre deux requêtes identiques', async () => {
    (await engines.acquire(VLLM_MINISTRAL, settings)).release();
    (await engines.acquire(VLLM_MINISTRAL, { ...settings })).release();
    expect(vllm.launches).toBe(1);
    expect(engines.status).toMatchObject({ phase: 'ready', buildId: VLLM_MINISTRAL });
  });

  it('arrête l’ancien moteur avant de charger le nouveau', async () => {
    (await engines.acquire(VLLM_MINISTRAL, settings)).release();
    ollama.onLaunch = () => {
      expect(vllm.stops).toBe(1);
      return Promise.resolve();
    };
    (await engines.acquire(OLLAMA_MINISTRAL, settings)).release();
    expect(ollama.launches).toBe(1);
  });

  it('refuse de changer de moteur pendant une génération, puis l’accepte', async () => {
    const lease = await engines.acquire(VLLM_MINISTRAL, settings);
    await expect(engines.acquire(OLLAMA_MINISTRAL, settings)).rejects.toThrow('génère déjà');
    lease.release();
    lease.release();
    (await engines.acquire(OLLAMA_MINISTRAL, settings)).release();
    expect(engines.status.buildId).toBe(OLLAMA_MINISTRAL);
  });

  it('refuse des réglages qui dépassent la mémoire du GPU, sans toucher au moteur en place', async () => {
    (await engines.acquire(VLLM_MINISTRAL, settings)).release();
    const greedy = { ...settings, contextTokens: 32_768, maxParallel: 8 };
    await expect(engines.acquire(OLLAMA_GLM, greedy)).rejects.toThrow('Réduis le contexte');
    expect(vllm.stops).toBe(0);
    expect(engines.status.phase).toBe('ready');
  });

  it('signale un plantage et sait relancer ensuite', async () => {
    (await engines.acquire(VLLM_MINISTRAL, settings)).release();
    vllm.crash('vLLM s’est arrêté (code 1).');
    expect(engines.status).toMatchObject({ phase: 'failed', message: 'vLLM s’est arrêté (code 1).' });
    (await engines.acquire(VLLM_MINISTRAL, settings)).release();
    expect(engines.status.phase).toBe('ready');
  });

  it('nettoie derrière un lancement raté', async () => {
    vllm.onLaunch = () => Promise.reject(new Error('mémoire insuffisante'));
    await expect(engines.acquire(VLLM_MINISTRAL, settings)).rejects.toThrow('mémoire insuffisante');
    expect(vllm.stops).toBe(1);
    expect(engines.status).toMatchObject({ phase: 'failed', message: 'mémoire insuffisante' });
  });

  it('interrompt un chargement en cours sans le présenter comme une panne', async () => {
    vllm.onLaunch = (signal) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('interrompu'))));
    const loading = engines.acquire(VLLM_MINISTRAL, settings);
    const outcome = expect(loading).rejects.toThrow('Chargement annulé');
    await expect.poll(() => engines.status.phase).toBe('starting');
    await engines.stop();
    await outcome;
    expect(engines.status).toMatchObject({ phase: 'idle', buildId: null });
  });
});

describe('ChatService', () => {
  const chatWith = () =>
    new ChatService({
      engines,
      catalog,
      telemetry: new TelemetryService(),
      prompts: { system: 'Prompt par défaut', budgetReached: 'Je conclus.' },
      bandwidthBytesPerSecond: BANDWIDTH,
    });
  const kinds = (events: ChatEvent[]) => events.map((event) => event.type);

  it('diffuse la réponse puis les mesures', async () => {
    vllm.script = async function* () {
      yield token('answer', 'Bon');
      await Promise.resolve();
      yield token('answer', 'jour');
      yield usage(2);
    };
    const events = await collect(chatWith().chat(chatRequest(), never));
    expect(kinds(events)).toEqual(['engine', 'token', 'token', 'done']);
    expect(events.at(-1)).toMatchObject({
      metrics: { outputTokens: 2, promptTokens: 10 },
      session: { totalMs: { count: 1 } },
    });
    expect(vllm.requests[0]?.systemPrompt).toBe('Prompt par défaut');
  });

  it('n’envoie aucun prompt système quand il est vide, au lieu de celui par défaut', async () => {
    await collect(chatWith().chat(chatRequest({ systemPrompt: '' }), never));
    expect(vllm.requests[0]?.systemPrompt).toBe('');
  });

  it('coupe la réflexion au budget, puis reprend pour obtenir la réponse', async () => {
    let firstSignal: AbortSignal | undefined;
    vllm.script = async function* (request, signal) {
      if (request.resumeAfterThinking !== undefined) {
        yield token('answer', '1');
        yield usage(1, 150);
        return;
      }
      firstSignal = signal;
      await Promise.resolve();
      for (let i = 0; i < 10_000; i += 1) yield token('thinking', `t${i} `);
    };
    const request = chatRequest({ buildId: VLLM_QWEN, thinking: 'low' });
    const events = await collect(chatWith().chat(request, never));
    expect(events.filter((e) => e.type === 'token' && e.kind === 'thinking')).toHaveLength(128);
    expect(events).toContainEqual({ type: 'budget', tokens: 128 });
    expect(events.at(-1)).toMatchObject({
      type: 'done',
      metrics: { thinkingTokens: 128, outputTokens: 129 },
    });
    expect(vllm.requests).toHaveLength(2);
    expect(vllm.requests[1]?.resumeAfterThinking).toMatch(/^t0 .* t127\n\nJe conclus\.$/);
    // Sans annulation, le moteur continuerait à écrire un brouillon que personne ne lit.
    expect(firstSignal?.aborted).toBe(true);
  });

  it('transforme une erreur du moteur en événement et libère le moteur', async () => {
    vllm.script = async function* () {
      yield token('answer', 'Bon');
      await Promise.resolve();
      throw new Error('GPU perdu');
    };
    const events = await collect(chatWith().chat(chatRequest(), never));
    expect(events.at(-1)).toEqual({ type: 'error', message: 'GPU perdu' });
    await expect(engines.acquire(OLLAMA_MINISTRAL, settings)).resolves.toBeDefined();
  });
});

describe('BenchmarkService', () => {
  const memoryStore = () => {
    const runs: BenchmarkRun[] = [];
    const store: BenchmarkStore = {
      list: () => Promise.resolve(runs),
      add: (run) => Promise.resolve(void runs.unshift(run)),
      remove: () => Promise.resolve(),
    };
    return { runs, store };
  };
  const request = { buildId: VLLM_MINISTRAL, settings, levels: [1, 4], outputTokens: 8, promptTokens: 100 };
  const serviceWith = (store: BenchmarkStore) =>
    new BenchmarkService({
      engines,
      store,
      prompt: 'Histoire {{numero}}',
      bandwidthBytesPerSecond: BANDWIDTH,
    });

  it('envoie chaque vague d’un coup, mesure et enregistre', async () => {
    let inFlight = 0;
    let peak = 0;
    vllm.script = async function* () {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      yield token('answer', 'a');
      await new Promise((resolve) => setTimeout(resolve, 5));
      yield token('answer', 'b');
      inFlight -= 1;
      yield usage(8);
    };
    const { runs, store } = memoryStore();
    const events = await collect(serviceWith(store).run(request, never));
    expect(peak).toBe(4);
    expect(runs[0]?.levels.map((level) => [level.concurrency, level.outputTokens, level.failed])).toEqual([
      [1, 8, 0],
      [4, 32, 0],
    ]);
    expect(events.at(-1)).toMatchObject({ type: 'done' });
    // Une requête de chauffe, puis 1 + 4 ; tous les prompts commencent différemment pour contourner le cache de préfixe.
    expect(vllm.requests).toHaveLength(6);
    expect(new Set(vllm.requests.map((r) => r.systemPrompt)).size).toBe(6);
    expect(vllm.requests.every((r) => r.ignoreEndOfSequence)).toBe(true);
  });

  it('ajuste le remplissage pour atteindre le nombre de tokens demandé, et garde le compte du moteur', async () => {
    vllm.script = async function* (sent) {
      await Promise.resolve();
      yield token('answer', 'a');
      yield usage(8, 40 + Math.max(0, Math.round(((sent.messages[0]?.content.length ?? 0) - 12) / 3.3)));
    };
    const { runs, store } = memoryStore();
    await collect(serviceWith(store).run(request, never));
    expect(vllm.requests[0]?.messages[0]?.content).toBe('Histoire 0');
    expect(Math.abs((runs[0]?.promptTokens ?? 0) - 100)).toBeLessThanOrEqual(2);
  });

  it('compte les échecs sans abandonner la vague', async () => {
    let calls = 0;
    vllm.script = async function* () {
      calls += 1;
      const rank = calls;
      await Promise.resolve();
      if (rank === 4) throw new Error('refusée');
      yield token('answer', 'a');
      yield usage(8);
    };
    const { runs, store } = memoryStore();
    await collect(serviceWith(store).run(request, never));
    expect(runs[0]?.levels[1]).toMatchObject({ failed: 1, outputTokens: 24 });
  });

  it('n’enregistre rien quand on l’arrête', async () => {
    const abort = new AbortController();
    vllm.script = async function* (_request, signal) {
      yield token('answer', 'a');
      if (vllm.requests.length > 1) {
        abort.abort();
        signal.throwIfAborted();
      }
      await Promise.resolve();
      yield usage(1);
    };
    const { runs, store } = memoryStore();
    await collect(serviceWith(store).run(request, abort.signal));
    expect(runs).toEqual([]);
    await expect(engines.acquire(OLLAMA_MINISTRAL, settings)).resolves.toBeDefined();
  });
});

describe('TokenService', () => {
  it('ne charge le tokenizer qu’une fois par modèle, sans lancer de moteur', async () => {
    const tokens = new TokenService({ vllm, ollama }, catalog);
    expect(
      await Promise.all([tokens.count(VLLM_MINISTRAL, 'abc'), tokens.count(VLLM_MINISTRAL, 'a')]),
    ).toEqual([3, 1]);
    expect(vllm).toMatchObject({ tokenizerLoads: 1, launches: 0 });
  });

  it('réessaie quand le modèle a été téléchargé entre-temps', async () => {
    const tokens = new TokenService({ vllm, ollama }, catalog);
    vllm.tokenizer = null;
    expect(await tokens.count(VLLM_MINISTRAL, 'abc')).toBeNull();
    vllm.tokenizer = (text) => text.length;
    expect(await tokens.count(VLLM_MINISTRAL, 'abc')).toBe(3);
  });
});
