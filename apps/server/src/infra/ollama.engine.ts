import { access, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { effectiveContextTokens, type EngineLiveStats, type EngineSettings } from '@lab/shared';
import { AppError } from '../entities/errors.ts';
import type { ServableModel } from '../entities/model.entity.ts';
import type {
  EngineChunk,
  GenerationRequest,
  InferenceEngine,
  TokenCounter,
} from '../services/engine.port.ts';
import { findExecutable } from './executable.ts';
import { postStream, readError } from './http-stream.ts';
import { ProcessSupervisor } from './process.supervisor.ts';
import { ggufCounter } from './tokenizer.ts';

const START_TIMEOUT_MS = 30_000;
const LOAD_TIMEOUT_MS = 300_000;

interface OllamaLine {
  message?: { content?: string; thinking?: string };
  /** Texte renvoyé par /api/generate, qui n'a pas de champ `message`. */
  response?: string;
  done?: boolean;
  done_reason?: string;
  error?: string;
  prompt_eval_count?: number;
  prompt_eval_cached_count?: number;
  prompt_eval_duration?: number;
  eval_count?: number;
  logprobs?: { token: string; logprob: number; top_logprobs?: { token: string; logprob: number }[] }[];
}

interface OllamaManifest {
  layers: { mediaType: string; digest: string }[];
}

/**
 * Un serveur Ollama dédié, sur son propre port : le parallélisme et la précision du KV cache
 * se règlent au lancement, et on ne touche pas à celui que l'utilisateur fait déjà tourner.
 */
export class OllamaEngine implements InferenceEngine {
  readonly #supervisor = new ProcessSupervisor();
  readonly #command: string;
  readonly #port: number;
  readonly #url: string;
  readonly #modelsDir: string;
  #inFlight = 0;
  #slots = 0;
  #kvCacheTokens: number | null = null;

  constructor(options: { command: string; port: number; modelsDir?: string }) {
    this.#command = options.command;
    this.#port = options.port;
    this.#url = `http://127.0.0.1:${options.port}`;
    this.#modelsDir = options.modelsDir ?? process.env.OLLAMA_MODELS ?? join(homedir(), '.ollama', 'models');
  }

  async launch(model: ServableModel, settings: EngineSettings, signal: AbortSignal): Promise<void> {
    await this.#supervisor.start({
      name: 'Ollama',
      command: this.#command,
      args: ['serve'],
      port: this.#port,
      env: {
        OLLAMA_HOST: `127.0.0.1:${this.#port}`,
        OLLAMA_NUM_PARALLEL: String(settings.maxParallel),
        OLLAMA_CONTEXT_LENGTH: String(settings.contextTokens),
        OLLAMA_KV_CACHE_TYPE: settings.kvCacheType,
        // Requis par llama.cpp pour quantiser le KV cache.
        OLLAMA_FLASH_ATTENTION: '1',
        OLLAMA_MAX_LOADED_MODELS: '1',
        OLLAMA_KEEP_ALIVE: '-1',
        // Le dossier de modèles est partagé : le ménage au démarrage effacerait un téléchargement en cours ailleurs.
        OLLAMA_NOPRUNE: '1',
        OLLAMA_NO_CLOUD: '1',
      },
    });
    await this.#supervisor.waitUntil(() => this.#ping(), signal, START_TIMEOUT_MS);
    this.#slots = settings.maxParallel;
    this.#kvCacheTokens = effectiveContextTokens(model.build, settings) * settings.maxParallel;
    // Une requête sans prompt charge le modèle, sans rien générer.
    const response = await fetch(`${this.#url}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: model.build.ref,
        options: { num_ctx: settings.contextTokens },
        keep_alive: -1,
        stream: false,
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(LOAD_TIMEOUT_MS)]),
    });
    if (!response.ok)
      throw new AppError(`Ollama n'a pas chargé le modèle : ${await readError(response)}`, 502);
  }

  async stop(): Promise<void> {
    await this.#supervisor.stop();
    this.#inFlight = 0;
    this.#slots = 0;
    this.#kvCacheTokens = null;
  }

  killNow(): void {
    this.#supervisor.killNow();
  }

  async *generate(request: GenerationRequest, signal: AbortSignal): AsyncGenerator<EngineChunk> {
    this.#inFlight += 1;
    try {
      const resumed = request.resumeAfterThinking !== undefined;
      const path = resumed ? '/api/generate' : '/api/chat';
      const stream = await postStream(`${this.#url}${path}`, toOllamaBody(request), signal);
      for await (const line of stream) yield* parseOllamaLine(line);
    } finally {
      this.#inFlight -= 1;
    }
  }

  /** Ollama n'expose pas sa file d'attente : on la déduit des requêtes envoyées et du nombre de places. */
  liveStats(): Promise<EngineLiveStats | null> {
    return Promise.resolve({
      running: Math.min(this.#inFlight, this.#slots),
      waiting: Math.max(0, this.#inFlight - this.#slots),
      kvCacheUsage: null,
      kvCacheTokens: this.#kvCacheTokens,
      prefixCacheHitRate: null,
    });
  }

  async isAvailable(): Promise<boolean> {
    return (await findExecutable(this.#command)) !== null;
  }

  /** Lit les manifestes sur le disque : la réponse reste juste même si aucun serveur Ollama ne tourne. */
  async installedRefs(refs: readonly string[]): Promise<Set<string>> {
    const found = await Promise.all(
      refs.map(async (ref) => ((await exists(this.#manifestPath(ref))) ? ref : null)),
    );
    return new Set(found.filter((ref) => ref !== null));
  }

  /** Ollama n'a pas de route de tokenisation : on lit le vocabulaire dans le GGUF, que le manifeste désigne. */
  async loadTokenizer(ref: string): Promise<TokenCounter | null> {
    const path = this.#manifestPath(ref);
    if (!(await exists(path))) return null;
    const { layers } = JSON.parse(await readFile(path, 'utf8')) as OllamaManifest;
    const weights = layers.find((layer) => layer.mediaType === 'application/vnd.ollama.image.model');
    if (!weights) throw new Error(`Le manifeste Ollama de ${ref} ne cite aucun fichier de poids.`);
    return ggufCounter(join(this.#modelsDir, 'blobs', weights.digest.replace(':', '-')));
  }

  logs(): string[] {
    return this.#supervisor.logs();
  }

  onCrash(listener: (message: string) => void): void {
    this.#supervisor.onCrash(listener);
  }

  async #ping(): Promise<boolean> {
    return (await fetch(`${this.#url}/api/version`)).ok;
  }

  #manifestPath(ref: string): string {
    const [name = ref, tag = 'latest'] = ref.split(':');
    const path = name.includes('/') ? name.split('/') : ['registry.ollama.ai', 'library', name];
    return join(this.#modelsDir, 'manifests', ...path, tag);
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export function toOllamaBody(request: GenerationRequest): Record<string, unknown> {
  const { sampling } = request;
  return {
    model: request.model.build.ref,
    stream: true,
    ...(request.topLogprobs > 0 ? { logprobs: true, top_logprobs: request.topLogprobs } : {}),
    ...promptFields(request),
    options: {
      num_ctx: request.settings.contextTokens,
      num_predict: sampling.maxTokens,
      temperature: sampling.temperature,
      top_p: sampling.topP,
      top_k: sampling.topK,
      min_p: sampling.minP,
      repeat_penalty: sampling.repeatPenalty,
      ...(sampling.seed === null ? {} : { seed: sampling.seed }),
    },
  };
}

function promptFields(request: GenerationRequest): Record<string, unknown> {
  const { systemPrompt, messages, model, resumeAfterThinking: thinking } = request;
  if (thinking !== undefined) {
    if (!model.renderResumedPrompt) {
      throw new Error(`${model.card.name} n'a pas de prompt de reprise pour Ollama.`);
    }
    return { raw: true, prompt: model.renderResumedPrompt({ systemPrompt, messages, thinking }) };
  }
  return {
    think: request.thinking,
    messages: [
      { role: 'system', content: systemPrompt },
      ...messages.map(({ role, content, images }) => ({
        role,
        content,
        ...(images?.length ? { images: images.map((image) => image.slice(image.indexOf(',') + 1)) } : {}),
      })),
    ],
  };
}

export function* parseOllamaLine(line: string): Generator<EngineChunk> {
  const data = JSON.parse(line) as OllamaLine;
  if (data.error) throw new AppError(`Ollama : ${data.error}`, 502);
  const [logprob] = data.logprobs ?? [];
  const details = logprob
    ? {
        logprob: logprob.logprob,
        alternatives: (logprob.top_logprobs ?? []).map(({ token, logprob: value }) => ({
          token,
          logprob: value,
        })),
      }
    : {};
  if (data.message?.thinking)
    yield { type: 'token', kind: 'thinking', text: data.message.thinking, ...details };
  const answer = data.message?.content ?? data.response;
  if (answer) yield { type: 'token', kind: 'answer', text: answer, ...details };
  if (data.done) {
    yield {
      type: 'usage',
      promptTokens: data.prompt_eval_count ?? 0,
      cachedPromptTokens: data.prompt_eval_cached_count ?? 0,
      outputTokens: data.eval_count ?? 0,
      finishReason: data.done_reason ?? 'stop',
      // Ollama compte en nanosecondes.
      ...(data.prompt_eval_duration === undefined ? {} : { prefillMs: data.prompt_eval_duration / 1e6 }),
    };
  }
}
