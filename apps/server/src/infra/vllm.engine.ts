import type { EngineLiveStats, EngineSettings } from '@lab/shared';
import { AppError } from '../entities/errors.ts';
import type { ServableModel } from '../entities/model.entity.ts';
import type {
  EngineChunk,
  GenerationRequest,
  InferenceEngine,
  TokenCounter,
} from '../services/engine.port.ts';
import { findExecutable } from './executable.ts';
import { findSnapshot, loadablePath } from './hf-cache.ts';
import { postStream } from './http-stream.ts';
import { ProcessSupervisor } from './process.supervisor.ts';
import { huggingFaceCounter } from './tokenizer.ts';

const LOAD_TIMEOUT_MS = 300_000;
const MAX_LOGPROBS = 20;
const MAX_IMAGES = 4;

interface VllmChunk {
  error?: { message?: string } | string;
  choices?: {
    delta?: { content?: string | null; reasoning?: string | null; reasoning_content?: string | null };
    logprobs?: {
      content?: { token: string; logprob: number; top_logprobs?: { token: string; logprob: number }[] }[];
    } | null;
    finish_reason?: string | null;
  }[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    prompt_tokens_details?: { cached_tokens?: number } | null;
  } | null;
}

export class VllmEngine implements InferenceEngine {
  readonly #supervisor = new ProcessSupervisor();
  readonly #command: string;
  readonly #port: number;
  readonly #url: string;
  readonly #cacheDir: string;
  readonly #viewsDir: string;

  constructor(options: { command: string; port: number; cacheDir: string; viewsDir: string }) {
    this.#command = options.command;
    this.#port = options.port;
    this.#url = `http://127.0.0.1:${options.port}`;
    this.#cacheDir = options.cacheDir;
    this.#viewsDir = options.viewsDir;
  }

  async launch(model: ServableModel, settings: EngineSettings, signal: AbortSignal): Promise<void> {
    const snapshot = await findSnapshot(this.#cacheDir, model.build.ref);
    if (!snapshot) {
      throw new AppError(
        `${model.build.ref} n'est pas téléchargé. Lance : ${model.build.installCommand}`,
        409,
      );
    }
    const path = await loadablePath(snapshot, this.#viewsDir, model.build.ref.replaceAll('/', '--'));
    await this.#supervisor.start({
      name: 'vLLM',
      command: this.#command,
      args: vllmArgs(path, model, settings, this.#port),
      port: this.#port,
      // Tout est déjà sur le disque : sans ce mode, une connexion lente bloque le démarrage plusieurs minutes.
      env: { HF_HUB_OFFLINE: '1', PYTHONUNBUFFERED: '1' },
    });
    try {
      await this.#supervisor.waitUntil(() => this.#ping(), signal, LOAD_TIMEOUT_MS);
      await this.#warmUp(model, settings, signal);
    } catch (error) {
      throw explainLaunchFailure(this.#supervisor.logs(), error);
    }
  }

  stop(): Promise<void> {
    return this.#supervisor.stop();
  }

  killNow(): void {
    this.#supervisor.killNow();
  }

  async *generate(request: GenerationRequest, signal: AbortSignal): AsyncGenerator<EngineChunk> {
    const stream = await postStream(`${this.#url}/v1/chat/completions`, toVllmBody(request), signal);
    const parser = new VllmStreamParser(request.resumeAfterThinking !== undefined);
    for await (const line of stream) yield* parser.parse(line);
  }

  async liveStats(): Promise<EngineLiveStats | null> {
    try {
      const response = await fetch(`${this.#url}/metrics`, { signal: AbortSignal.timeout(1000) });
      return parseVllmMetrics(await response.text(), this.#supervisor.logs());
    } catch {
      // Le serveur de métriques répond en retard quand le GPU est saturé : on saute ce point de mesure.
      return null;
    }
  }

  async isAvailable(): Promise<boolean> {
    return (await findExecutable(this.#command)) !== null;
  }

  async installedRefs(refs: readonly string[]): Promise<Set<string>> {
    const found = await Promise.all(
      refs.map(async (ref) => ((await findSnapshot(this.#cacheDir, ref)) ? ref : null)),
    );
    return new Set(found.filter((ref) => ref !== null));
  }

  async loadTokenizer(ref: string): Promise<TokenCounter | null> {
    const snapshot = await findSnapshot(this.#cacheDir, ref);
    return snapshot ? huggingFaceCounter(snapshot) : null;
  }

  logs(): string[] {
    return this.#supervisor.logs();
  }

  onCrash(listener: (message: string) => void): void {
    this.#supervisor.onCrash(listener);
  }

  /** La première requête compile les noyaux Metal : on la fait ici, sinon elle fausse le premier TTFT affiché. */
  async #warmUp(model: ServableModel, settings: EngineSettings, signal: AbortSignal): Promise<void> {
    const request: GenerationRequest = {
      model,
      settings,
      systemPrompt: 'Chauffe.',
      messages: [{ role: 'user', content: 'Compte de un à cinquante. '.repeat(8) }],
      sampling: { temperature: 0, topP: 1, topK: 0, minP: 0, repeatPenalty: 1, maxTokens: 4, seed: null },
      thinking: false,
      topLogprobs: 0,
    };
    const chunks = this.generate(request, signal)[Symbol.asyncIterator]();
    while (!(await chunks.next()).done);
  }

  async #ping(): Promise<boolean> {
    return (await fetch(`${this.#url}/health`)).ok;
  }
}

export function vllmArgs(
  path: string,
  model: ServableModel,
  settings: EngineSettings,
  port: number,
): string[] {
  const { card, build } = model;
  return [
    'serve',
    path,
    ...['--host', '127.0.0.1', '--port', String(port)],
    ...['--served-model-name', build.id],
    ...['--max-model-len', String(settings.contextTokens)],
    ...['--max-num-seqs', String(settings.maxParallel)],
    ...['--kv-cache-memory-bytes', String(Math.round(settings.kvCacheGb * 1e9))],
    ...['--max-logprobs', String(MAX_LOGPROBS)],
    settings.prefixCaching ? '--enable-prefix-caching' : '--no-enable-prefix-caching',
    '--enable-prompt-tokens-details',
    // Sépare la réflexion de la réponse dans le flux.
    ...(card.thinkingLevels.length > 1 ? ['--reasoning-parser', 'qwen3'] : []),
    ...(build.vision ? ['--limit-mm-per-prompt', JSON.stringify({ image: MAX_IMAGES, video: 0 })] : []),
  ];
}

export function toVllmBody(request: GenerationRequest): Record<string, unknown> {
  const { sampling, resumeAfterThinking: thinking } = request;
  const messages: unknown[] = [
    { role: 'system', content: request.systemPrompt },
    ...request.messages.map(({ role, content, images }) => ({
      role,
      content: images?.length
        ? [
            ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
            { type: 'text', text: content },
          ]
        : content,
    })),
  ];
  if (thinking !== undefined) {
    messages.push({ role: 'assistant', content: `<think>\n${thinking}\n</think>\n\n` });
  }
  return {
    model: request.model.build.id,
    stream: true,
    stream_options: { include_usage: true },
    messages,
    max_tokens: sampling.maxTokens,
    temperature: sampling.temperature,
    top_p: sampling.topP,
    // vLLM note « désactivé » 0 comme Ollama, mais refuse un top_k négatif autre que -1.
    top_k: sampling.topK,
    min_p: sampling.minP,
    repetition_penalty: sampling.repeatPenalty,
    ...(sampling.seed === null ? {} : { seed: sampling.seed }),
    ...(request.topLogprobs > 0 ? { logprobs: true, top_logprobs: request.topLogprobs } : {}),
    ...(request.ignoreEndOfSequence ? { ignore_eos: true } : {}),
    ...(thinking === undefined
      ? { chat_template_kwargs: { enable_thinking: request.thinking } }
      : { add_generation_prompt: false, continue_final_message: true }),
  };
}

export class VllmStreamParser {
  #finishReason = 'stop';
  /** Après une reprise, la réponse commence par les sauts de ligne qui suivent la balise de réflexion. */
  #trimStart: boolean;

  constructor(trimStart = false) {
    this.#trimStart = trimStart;
  }

  *parse(line: string): Generator<EngineChunk> {
    if (!line.startsWith('data: ') || line === 'data: [DONE]') return;
    const chunk = JSON.parse(line.slice('data: '.length)) as VllmChunk;
    if (chunk.error) {
      const message = typeof chunk.error === 'string' ? chunk.error : chunk.error.message;
      throw new AppError(`vLLM : ${message ?? 'erreur inconnue'}`, 502);
    }
    const choice = chunk.choices?.[0];
    if (choice?.finish_reason) this.#finishReason = choice.finish_reason;
    const thinking = choice?.delta?.reasoning ?? choice?.delta?.reasoning_content;
    const answer = this.#trimStart ? choice?.delta?.content?.trimStart() : choice?.delta?.content;
    const [logprob] = choice?.logprobs?.content ?? [];
    const details = logprob
      ? {
          logprob: logprob.logprob,
          alternatives: (logprob.top_logprobs ?? []).map(({ token, logprob: value }) => ({
            token,
            logprob: value,
          })),
        }
      : {};
    if (thinking) yield { type: 'token', kind: 'thinking', text: thinking, ...details };
    if (answer) {
      this.#trimStart = false;
      yield { type: 'token', kind: 'answer', text: answer, ...details };
    }
    if (chunk.usage) {
      yield {
        type: 'usage',
        promptTokens: chunk.usage.prompt_tokens,
        cachedPromptTokens: chunk.usage.prompt_tokens_details?.cached_tokens ?? 0,
        outputTokens: chunk.usage.completion_tokens,
        finishReason: this.#finishReason,
      };
    }
  }
}

export function parseVllmMetrics(text: string, logs: readonly string[]): EngineLiveStats {
  const value = (name: string): number | null => {
    const match = new RegExp(`^vllm:${name}(?:\\{[^}]*\\})? ([\\d.eE+-]+)$`, 'm').exec(text);
    return match ? Number(match[1]) : null;
  };
  const queries = value('prefix_cache_queries_total');
  const capacity = logs
    .map((line) => /KV cache size: ([\d,]+) tokens/.exec(line)?.[1])
    .find((match) => match !== undefined);
  return {
    running: value('num_requests_running') ?? 0,
    waiting: value('num_requests_waiting') ?? 0,
    kvCacheUsage: value('kv_cache_usage_perc'),
    kvCacheTokens: capacity ? Number(capacity.replaceAll(',', '')) : null,
    prefixCacheHitRate: queries ? (value('prefix_cache_hits_total') ?? 0) / queries : null,
  };
}

/** Traduit les deux échecs de démarrage que l'on rencontre vraiment sur un Mac, et laisse passer les autres. */
function explainLaunchFailure(logs: readonly string[], error: unknown): unknown {
  if (
    logs.some((line) => /KV commit probe: the machine paged memory out|not enough Metal memory/.test(line))
  ) {
    return new AppError(
      'La mémoire libre ne suffit pas pour ce KV cache : macOS a commencé à la compresser. ' +
        'Baisse la réserve de KV cache ou ferme des applications, puis réessaie.',
      507,
      { cause: error },
    );
  }
  if (logs.some((line) => line.includes("model's max seq len"))) {
    return new AppError(
      'Le KV cache réservé ne contient même pas une conversation de cette longueur. ' +
        'Augmente la réserve de KV cache ou réduis le contexte.',
      400,
      { cause: error },
    );
  }
  return error;
}
