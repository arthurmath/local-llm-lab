import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import {
  benchmarkRequestSchema,
  chatRequestSchema,
  loadRequestSchema,
  tokenCountRequestSchema,
  type BenchmarkEvent,
  type CatalogResponse,
  type ChatEvent,
  type EngineName,
  type Hardware,
  type LiveSnapshot,
  type TokenCountResponse,
} from '@lab/shared';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { z } from 'zod';
import { AppError, errorMessage } from '../entities/errors.ts';
import type { BenchmarkService } from '../services/benchmark.service.ts';
import type { CatalogService } from '../services/catalog.service.ts';
import type { ChatService } from '../services/chat.service.ts';
import type { InferenceEngine } from '../services/engine.port.ts';
import type { EngineService } from '../services/engine.service.ts';
import type { SystemProbe } from '../services/system.port.ts';
import type { TokenService } from '../services/token.service.ts';
import { sendEvents } from './ndjson.ts';

const LIVE_INTERVAL_MS = 1000;
/** Quatre images en base64 tiennent largement. */
const BODY_LIMIT = 40 * 1024 * 1024;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export interface AppDependencies {
  catalog: CatalogService;
  engines: EngineService;
  adapters: Record<EngineName, InferenceEngine>;
  chat: ChatService;
  tokens: TokenService;
  benchmark: BenchmarkService;
  probe: SystemProbe;
  hardware: Hardware;
  defaultSystemPrompt: string;
  simulated: boolean;
  webDir: string;
  logger: FastifyServerOptions['logger'];
}

export async function createApp(deps: AppDependencies): Promise<FastifyInstance> {
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: BODY_LIMIT, forceCloseConnections: true });

  // L'app n'a pas de mot de passe : on refuse tout autre nom d'hôte pour qu'un site web ne puisse pas
  // l'atteindre en faisant pointer son domaine vers 127.0.0.1 (DNS rebinding).
  app.addHook('onRequest', (request, _reply, done) => {
    const local = LOCAL_HOSTS.has(request.host.replace(/:\d+$/, ''));
    done(local ? undefined : new AppError('Accès local uniquement.', 403));
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof z.ZodError) {
      return reply.code(400).send({ message: `Requête invalide : ${z.prettifyError(error)}` });
    }
    const status =
      error instanceof AppError ? error.statusCode : ((error as { statusCode?: number }).statusCode ?? 500);
    if (status >= 500) request.log.error(error);
    return reply.code(status).send({ message: errorMessage(error) });
  });

  app.get('/api/catalog', async (): Promise<CatalogResponse> => {
    const builds = deps.catalog.models.flatMap((model) => model.builds);
    const installed = await Promise.all(
      (['vllm', 'ollama'] as const).map(async (name) => {
        const candidates = builds.filter((build) => build.engine === name);
        const refs = await deps.adapters[name].installedRefs(candidates.map((build) => build.ref));
        return candidates.filter((build) => refs.has(build.ref)).map((build) => build.id);
      }),
    );
    const [vllm, ollama] = await Promise.all([
      deps.adapters.vllm.isAvailable(),
      deps.adapters.ollama.isAvailable(),
    ]);
    return {
      models: [...deps.catalog.models],
      installedBuilds: installed.flat(),
      hardware: deps.hardware,
      engines: { vllm, ollama },
      defaultSystemPrompt: deps.defaultSystemPrompt,
      simulated: deps.simulated,
    };
  });

  const snapshot = async (): Promise<LiveSnapshot> => {
    const [live, system] = await Promise.all([deps.engines.liveStats(), deps.probe.stats()]);
    return { engine: deps.engines.status, live, system, logs: deps.engines.logs.slice(-80) };
  };
  app.get('/api/live', (_request, reply) =>
    sendEvents(reply, async function* (signal) {
      while (!signal.aborted) {
        yield await snapshot();
        await new Promise((resolve) => setTimeout(resolve, LIVE_INTERVAL_MS));
      }
    }),
  );

  app.post('/api/engine/load', async (request) => {
    const { buildId, settings } = loadRequestSchema.parse(request.body);
    const lease = await deps.engines.acquire(buildId, settings);
    lease.release();
    return deps.engines.status;
  });

  app.post('/api/engine/stop', async () => {
    await deps.engines.stop();
    return deps.engines.status;
  });

  app.post('/api/chat', (request, reply) => {
    const body = chatRequestSchema.parse(request.body);
    return sendEvents(reply, (signal) => withErrors<ChatEvent>(deps.chat.chat(body, signal)));
  });

  app.post('/api/tokens', async (request): Promise<TokenCountResponse> => {
    const { buildId, text } = tokenCountRequestSchema.parse(request.body);
    return { tokens: await deps.tokens.count(buildId, text) };
  });

  app.post('/api/benchmarks', (request, reply) => {
    const body = benchmarkRequestSchema.parse(request.body);
    return sendEvents(reply, (signal) => withErrors<BenchmarkEvent>(deps.benchmark.run(body, signal)));
  });
  app.get('/api/benchmarks', () => deps.benchmark.history());
  app.delete('/api/benchmarks/:id', async (request, reply) => {
    await deps.benchmark.remove(z.object({ id: z.uuid() }).parse(request.params).id);
    return reply.code(204).send();
  });

  if (existsSync(deps.webDir)) {
    await app.register(fastifyStatic, { root: deps.webDir });
    app.setNotFoundHandler((request, reply) =>
      request.method === 'GET' && !request.url.startsWith('/api/')
        ? reply.sendFile('index.html')
        : reply.code(404).send({ message: 'Route inconnue.' }),
    );
  }
  return app;
}

/** Une erreur levée avant le premier événement (réglages refusés, moteur occupé) arrive aussi dans le flux. */
async function* withErrors<T>(
  events: AsyncIterable<T>,
): AsyncGenerator<T | { type: 'error'; message: string }> {
  try {
    yield* events;
  } catch (error) {
    if (!(error instanceof AppError)) console.error('Erreur inattendue pendant un flux', error);
    yield { type: 'error', message: errorMessage(error) };
  }
}
