import { randomUUID } from 'node:crypto';
import {
  describe,
  type BenchmarkEvent,
  type BenchmarkRequest,
  type BenchmarkRun,
  type LevelResult,
  type RequestTrace,
} from '@lab/shared';
import { errorMessage } from '../entities/errors.ts';
import type { EngineLease, EngineService } from './engine.service.ts';
import type { GenerationRequest } from './engine.port.ts';

export interface BenchmarkStore {
  list(): Promise<BenchmarkRun[]>;
  add(run: BenchmarkRun): Promise<void>;
  remove(id: string): Promise<void>;
}

const PROGRESS_INTERVAL_MS = 200;
/** Mesuré sur la phrase de remplissage : 66 caractères pour 20 tokens. */
const CHARACTERS_PER_TOKEN = 3.3;

interface TokenCount {
  prompt: number;
  output: number;
}

/** Envoie des vagues de requêtes simultanées et mesure ce que chaque utilisateur aurait ressenti. */
export class BenchmarkService {
  readonly #engines: EngineService;
  readonly #store: BenchmarkStore;
  readonly #prompt: string;
  readonly #bandwidth: number;

  constructor(deps: {
    engines: EngineService;
    store: BenchmarkStore;
    prompt: string;
    bandwidthBytesPerSecond: number;
  }) {
    this.#engines = deps.engines;
    this.#store = deps.store;
    this.#prompt = deps.prompt;
    this.#bandwidth = deps.bandwidthBytesPerSecond;
  }

  history(): Promise<BenchmarkRun[]> {
    return this.#store.list();
  }

  remove(id: string): Promise<void> {
    return this.#store.remove(id);
  }

  async *run(request: BenchmarkRequest, signal: AbortSignal): AsyncGenerator<BenchmarkEvent> {
    const lease = await this.#engines.acquire(request.buildId, request.settings);
    try {
      yield { type: 'engine', status: this.#engines.status };
      // Requête à blanc : elle compile les noyaux Metal et dit combien de tokens pèse le prompt sans remplissage.
      const bare = await this.#send(lease, request, this.#promptOf(-1, 0), 4, signal, () => undefined);
      const filler = Math.max(0, request.promptTokens - (bare?.prompt ?? 0));
      const promptCounts: number[] = [];
      const levels: LevelResult[] = [];
      for (const concurrency of request.levels) {
        yield { type: 'level-start', concurrency };
        const result = yield* this.#wave(lease, request, filler, concurrency, signal, promptCounts);
        levels.push(result);
        yield { type: 'level-done', result };
      }
      const run: BenchmarkRun = {
        id: randomUUID(),
        startedAt: new Date().toISOString(),
        buildId: request.buildId,
        settings: request.settings,
        outputTokens: request.outputTokens,
        // Le compte du moteur, pas la demande : c'est lui qui explique le TTFT.
        promptTokens: Math.round(describe(promptCounts)?.mean ?? request.promptTokens),
        levels,
      };
      await this.#store.add(run);
      yield { type: 'done', run };
    } catch (error) {
      if (signal.aborted) return;
      yield { type: 'error', message: errorMessage(error) };
    } finally {
      lease.release();
    }
  }

  async *#wave(
    lease: EngineLease,
    request: BenchmarkRequest,
    fillerTokens: number,
    concurrency: number,
    signal: AbortSignal,
    promptCounts: number[],
  ): AsyncGenerator<BenchmarkEvent, LevelResult> {
    const startedAt = performance.now();
    const elapsed = () => performance.now() - startedAt;
    const traces: RequestTrace[] = Array.from({ length: concurrency }, (_, index) => ({
      index,
      startMs: 0,
      firstTokenMs: null,
      endMs: null,
      tokens: 0,
      error: null,
    }));
    const wave = Promise.all(
      traces.map(async (trace) => {
        trace.startMs = elapsed();
        try {
          const prompt = this.#promptOf(trace.index, fillerTokens);
          const total = await this.#send(lease, request, prompt, request.outputTokens, signal, () => {
            trace.firstTokenMs ??= elapsed();
            trace.tokens += 1;
          });
          if (!total) return;
          trace.tokens = total.output;
          promptCounts.push(total.prompt);
        } catch (error) {
          trace.error = errorMessage(error);
        } finally {
          trace.endMs = elapsed();
        }
      }),
    );
    let finished = false;
    const done = wave.finally(() => {
      finished = true;
    });
    for (;;) {
      await Promise.race([done, new Promise((resolve) => setTimeout(resolve, PROGRESS_INTERVAL_MS))]);
      signal.throwIfAborted();
      yield { type: 'progress', concurrency, traces: traces.map((trace) => ({ ...trace })) };
      // La valeur change pendant l'attente ci-dessus, ce que l'analyse statique ne voit pas.
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (finished) break;
    }
    const theoretical = lease.model.theoreticalTokensPerSecond(
      this.#bandwidth,
      request.settings,
      request.promptTokens + request.outputTokens / 2,
      concurrency,
    );
    return summarizeWave(traces, concurrency, theoretical);
  }

  /** Rend les nombres exacts de tokens annoncés par le moteur, ou null s'il ne les donne pas. */
  async #send(
    lease: EngineLease,
    request: BenchmarkRequest,
    prompt: string,
    outputTokens: number,
    signal: AbortSignal,
    onToken: () => void,
  ): Promise<TokenCount | null> {
    const generation: GenerationRequest = {
      model: lease.model,
      settings: request.settings,
      // L'identifiant ouvre le prompt : sinon le cache de préfixe rendrait les requêtes suivantes presque gratuites.
      systemPrompt: `Requête ${randomUUID().slice(0, 4)}.`,
      messages: [{ role: 'user', content: prompt }],
      sampling: {
        temperature: 0.7,
        topP: 0.95,
        topK: 0,
        minP: 0,
        repeatPenalty: 1,
        maxTokens: outputTokens,
        seed: null,
      },
      thinking: false,
      topLogprobs: 0,
      ignoreEndOfSequence: true,
    };
    let total: TokenCount | null = null;
    for await (const chunk of lease.engine.generate(generation, signal)) {
      if (chunk.type === 'token') onToken();
      else total = { prompt: chunk.promptTokens, output: chunk.outputTokens };
    }
    return total;
  }

  #promptOf(index: number, fillerTokens: number): string {
    const instruction = this.#prompt.replace('{{numero}}', String(index + 1));
    const missing = Math.round(fillerTokens * CHARACTERS_PER_TOKEN);
    if (missing === 0) return instruction;
    const filler = 'Le vent se lève sur la lande et les bruyères ploient sans rompre. ';
    return `${filler.repeat(Math.ceil(missing / filler.length)).slice(0, missing)}\n\n${instruction}`;
  }
}

export function summarizeWave(
  traces: readonly RequestTrace[],
  concurrency: number,
  theoreticalTokensPerSecond: number,
): LevelResult {
  const succeeded = traces.filter((t) => t.error === null && t.firstTokenMs !== null && t.endMs !== null);
  const wallMs = Math.max(0, ...traces.map((t) => t.endMs ?? 0));
  const outputTokens = succeeded.reduce((sum, t) => sum + t.tokens, 0);
  const rates = succeeded.flatMap((t) => {
    const decodeMs = (t.endMs ?? 0) - (t.firstTokenMs ?? 0);
    return decodeMs > 0 && t.tokens > 1 ? [((t.tokens - 1) * 1000) / decodeMs] : [];
  });
  return {
    concurrency,
    wallMs,
    outputTokens,
    failed: traces.length - succeeded.length,
    totalTokensPerSecond: wallMs > 0 ? (outputTokens * 1000) / wallMs : 0,
    theoreticalTokensPerSecond,
    perRequestTokensPerSecond: describe(rates),
    ttftMs: describe(succeeded.map((t) => (t.firstTokenMs ?? 0) - t.startMs)),
    latencyMs: describe(succeeded.map((t) => (t.endMs ?? 0) - t.startMs)),
    traces: [...traces],
  };
}
