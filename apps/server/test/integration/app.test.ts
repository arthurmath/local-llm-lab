import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_ENGINE_SETTINGS,
  type BenchmarkEvent,
  type CatalogResponse,
  type ChatEvent,
} from '@lab/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/http/app.ts';
import { FileBenchmarkRepository } from '../../src/infra/benchmark.repository.ts';
import { SimulatedEngine, SimulatedProbe } from '../../src/infra/simulated.engine.ts';
import { BenchmarkService } from '../../src/services/benchmark.service.ts';
import { ChatService } from '../../src/services/chat.service.ts';
import { EngineService } from '../../src/services/engine.service.ts';
import { TelemetryService } from '../../src/services/telemetry.service.ts';
import { TokenService } from '../../src/services/token.service.ts';
import { BANDWIDTH, catalog, chatRequest, GPU_BUDGET, OLLAMA_MINISTRAL, VLLM_MINISTRAL } from '../helpers.ts';

let app: FastifyInstance;
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'lab-app-'));
  const adapters = { vllm: new SimulatedEngine('vllm'), ollama: new SimulatedEngine('ollama') };
  const engines = new EngineService(adapters, catalog, GPU_BUDGET);
  const probe = new SimulatedProbe();
  app = await createApp({
    catalog,
    engines,
    adapters,
    probe,
    hardware: await probe.hardware(),
    chat: new ChatService({
      engines,
      catalog,
      telemetry: new TelemetryService(),
      prompts: { system: 'Système', budgetReached: 'Fin.' },
      bandwidthBytesPerSecond: BANDWIDTH,
    }),
    tokens: new TokenService(adapters, catalog),
    benchmark: new BenchmarkService({
      engines,
      store: new FileBenchmarkRepository(join(directory, 'essais.json')),
      prompt: 'Histoire {{numero}}',
      bandwidthBytesPerSecond: BANDWIDTH,
    }),
    defaultSystemPrompt: 'Système',
    simulated: true,
    webDir: join(directory, 'absent'),
    logger: false,
  });
});
afterEach(async () => {
  await app.close();
  await rm(directory, { recursive: true, force: true });
});

const events = <T>(body: string) =>
  body
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as T);
const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload });

describe('API', () => {
  it('décrit les modèles, ceux qui sont installés et la machine', async () => {
    const body = (await app.inject('/api/catalog')).json<CatalogResponse>();
    expect(body.models).toHaveLength(3);
    expect(body.installedBuilds).toContain(VLLM_MINISTRAL);
    expect(body.installedBuilds).not.toContain('ministral-3-14b.vllm.6bit');
    expect(body).toMatchObject({ simulated: true, engines: { vllm: true, ollama: true } });
  });

  it('discute en flux, token par token', async () => {
    const response = await post('/api/chat', chatRequest({ topLogprobs: 3 }));
    expect(response.headers['content-type']).toContain('application/x-ndjson');
    const received = events<ChatEvent>(response.body);
    expect(received[0]).toMatchObject({
      type: 'engine',
      status: { phase: 'ready', buildId: VLLM_MINISTRAL },
    });
    expect(received[1]).toHaveProperty('alternatives.length', 3);
    expect(received.at(-1)).toMatchObject({ type: 'done', metrics: { finishReason: 'stop' } });
  });

  it('teste la charge, garde l’essai, puis le supprime', async () => {
    const response = await post('/api/benchmarks', {
      buildId: OLLAMA_MINISTRAL,
      settings: { ...DEFAULT_ENGINE_SETTINGS, contextTokens: 1024, maxParallel: 2 },
      levels: [1, 4],
      outputTokens: 8,
      promptTokens: 16,
    });
    const last = events<BenchmarkEvent>(response.body).at(-1);
    if (last?.type !== 'done') throw new Error('Le test aurait dû se terminer.');
    // Deux places pour quatre requêtes : la moitié attend, et cela se voit dans le TTFT.
    const [alone, crowd] = last.run.levels;
    expect(crowd?.ttftMs?.p95).toBeGreaterThan(3 * (alone?.ttftMs?.p95 ?? Infinity));
    expect((await app.inject('/api/benchmarks')).json()).toHaveLength(1);
    const removed = await app.inject({ method: 'DELETE', url: `/api/benchmarks/${last.run.id}` });
    expect(removed.statusCode).toBe(204);
    expect((await app.inject('/api/benchmarks')).json()).toEqual([]);
  });

  it('charge et arrête un moteur à la demande', async () => {
    const loaded = await post('/api/engine/load', {
      buildId: VLLM_MINISTRAL,
      settings: DEFAULT_ENGINE_SETTINGS,
    });
    expect(loaded.json()).toMatchObject({ phase: 'ready' });
    expect((await post('/api/engine/stop', {})).json()).toMatchObject({ phase: 'idle', buildId: null });
  });

  it('compte les tokens d’un texte sans charger de moteur', async () => {
    const counted = await post('/api/tokens', { buildId: VLLM_MINISTRAL, text: 'Sois bref et clair.' });
    expect(counted.json()).toEqual({ tokens: 4 });
    expect((await post('/api/engine/stop', {})).json()).toMatchObject({ phase: 'idle' });
    expect((await post('/api/tokens', { buildId: 'inconnu', text: 'a' })).statusCode).toBe(404);
    expect((await post('/api/tokens', { buildId: VLLM_MINISTRAL })).statusCode).toBe(400);
  });

  it('explique ce qui ne va pas dans une requête', async () => {
    const invalid = await post('/api/chat', { ...chatRequest(), thinking: 'énorme' });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json<{ message: string }>().message).toContain('thinking');
    const unknown = events<ChatEvent>((await post('/api/chat', chatRequest({ buildId: 'inconnu' }))).body);
    expect(unknown).toEqual([{ type: 'error', message: expect.stringContaining('inconnu') as string }]);
  });

  it('refuse un autre nom d’hôte que la machine locale', async () => {
    const response = await app.inject({ url: '/api/catalog', headers: { host: 'pirate.example' } });
    expect(response.statusCode).toBe(403);
  });
});
