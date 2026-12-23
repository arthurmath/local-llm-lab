import { DEFAULT_ENGINE_SETTINGS, type ChatRequest, type EngineLiveStats, type Sampling } from '@lab/shared';
import { MODELS } from '../src/models/index.ts';
import { CatalogService } from '../src/services/catalog.service.ts';
import type {
  EngineChunk,
  GenerationRequest,
  InferenceEngine,
  TokenCounter,
} from '../src/services/engine.port.ts';

export const VLLM_MINISTRAL = 'ministral-3-14b.vllm.4bit';
export const OLLAMA_MINISTRAL = 'ministral-3-14b.ollama.q4_k_m';
export const VLLM_QWEN = 'qwen3.5-9b.vllm.4bit';
export const OLLAMA_GLM = 'glm-4.7-flash.ollama.ud-iq3_xxs';
export const GPU_BUDGET = 19_069_665_280;
export const BANDWIDTH = 153e9;

export const catalog = new CatalogService(MODELS);

export const SAMPLING: Sampling = {
  temperature: 0,
  topP: 1,
  topK: 0,
  minP: 0,
  repeatPenalty: 1,
  maxTokens: 100,
  seed: null,
};

export function generationRequest(
  buildId: string,
  change: Partial<GenerationRequest> = {},
): GenerationRequest {
  return {
    model: catalog.servable(buildId),
    settings: DEFAULT_ENGINE_SETTINGS,
    systemPrompt: 'Sois bref.',
    messages: [{ role: 'user', content: 'Salut' }],
    sampling: SAMPLING,
    thinking: false,
    topLogprobs: 0,
    ...change,
  };
}

export function chatRequest(change: Partial<ChatRequest> = {}): ChatRequest {
  return {
    buildId: VLLM_MINISTRAL,
    settings: DEFAULT_ENGINE_SETTINGS,
    sampling: SAMPLING,
    thinking: 'off',
    topLogprobs: 0,
    messages: [{ role: 'user', content: 'Salut' }],
    ...change,
  };
}

export async function collect<T>(events: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = [];
  for await (const event of events) all.push(event);
  return all;
}

/** Moteur piloté par le test : il rejoue un script et garde les requêtes reçues. */
export class ScriptedEngine implements InferenceEngine {
  readonly requests: GenerationRequest[] = [];
  launches = 0;
  stops = 0;
  tokenizerLoads = 0;
  tokenizer: TokenCounter | null = (text) => text.length;
  /** Remplace le lancement, par exemple pour le faire échouer ou attendre. */
  onLaunch: (signal: AbortSignal) => Promise<void> = () => Promise.resolve();
  script: (request: GenerationRequest, signal: AbortSignal) => AsyncIterable<EngineChunk> =
    async function* () {
      yield* [];
      await Promise.resolve();
    };
  #crash: (message: string) => void = () => undefined;

  async launch(_model: unknown, _settings: unknown, signal: AbortSignal): Promise<void> {
    this.launches += 1;
    await this.onLaunch(signal);
  }

  stop(): Promise<void> {
    this.stops += 1;
    return Promise.resolve();
  }

  generate(request: GenerationRequest, signal: AbortSignal): AsyncIterable<EngineChunk> {
    this.requests.push(request);
    return this.script(request, signal);
  }

  liveStats(): Promise<EngineLiveStats | null> {
    return Promise.resolve(null);
  }

  isAvailable(): Promise<boolean> {
    return Promise.resolve(true);
  }

  installedRefs(refs: readonly string[]): Promise<Set<string>> {
    return Promise.resolve(new Set(refs));
  }

  loadTokenizer(): Promise<TokenCounter | null> {
    this.tokenizerLoads += 1;
    return Promise.resolve(this.tokenizer);
  }

  logs(): string[] {
    return [];
  }

  killNow(): void {
    // Aucun processus derrière ce moteur.
  }

  onCrash(listener: (message: string) => void): void {
    this.#crash = listener;
  }

  crash(message: string): void {
    this.#crash(message);
  }
}
