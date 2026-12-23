import { THINKING_BUDGETS, type ChatEvent, type ChatRequest } from '@lab/shared';
import { errorMessage } from '../entities/errors.ts';
import { GenerationTrace } from '../entities/generation.entity.ts';
import type { CatalogService } from './catalog.service.ts';
import type { EngineService } from './engine.service.ts';
import type { GenerationRequest, InferenceEngine } from './engine.port.ts';
import type { TelemetryService } from './telemetry.service.ts';

export interface ChatPrompts {
  system: string;
  /** Phrase ajoutée à la réflexion quand on la coupe, pour que le modèle conclue au lieu de reprendre. */
  budgetReached: string;
}

export class ChatService {
  readonly #engines: EngineService;
  readonly #catalog: CatalogService;
  readonly #telemetry: TelemetryService;
  readonly #prompts: ChatPrompts;
  readonly #bandwidth: number;

  constructor(deps: {
    engines: EngineService;
    catalog: CatalogService;
    telemetry: TelemetryService;
    prompts: ChatPrompts;
    bandwidthBytesPerSecond: number;
  }) {
    this.#engines = deps.engines;
    this.#catalog = deps.catalog;
    this.#telemetry = deps.telemetry;
    this.#prompts = deps.prompts;
    this.#bandwidth = deps.bandwidthBytesPerSecond;
  }

  async *chat(request: ChatRequest, signal: AbortSignal): AsyncGenerator<ChatEvent> {
    const model = this.#catalog.servable(request.buildId);
    model.assertSupports({
      thinking: request.thinking,
      hasImages: request.messages.some((m) => (m.images?.length ?? 0) > 0),
    });
    const lease = await this.#engines.acquire(request.buildId, request.settings);
    try {
      yield { type: 'engine', status: this.#engines.status };
      // Le chronomètre part une fois le modèle chargé : le TTFT ne doit pas compter le chargement.
      const trace = new GenerationTrace(performance.now());
      const generation: GenerationRequest = {
        model,
        settings: request.settings,
        // Vide veut dire « aucun ». Il part quand même vers le moteur, en message système vide : si ce message
        // manque, le gabarit de Ministral injecte celui de Mistral (550 tokens).
        systemPrompt: request.systemPrompt ?? this.#prompts.system,
        messages: request.messages,
        sampling: request.sampling,
        thinking: request.thinking !== 'off',
        topLogprobs: request.topLogprobs,
      };
      const budget = request.thinking === 'off' ? null : THINKING_BUDGETS[request.thinking];
      yield* this.#generate(lease.engine, generation, budget, trace, signal);
      trace.end(performance.now());
      const context = trace.metrics(0);
      const metrics = trace.metrics(
        model.theoreticalTokensPerSecond(
          this.#bandwidth,
          request.settings,
          context.promptTokens + context.outputTokens / 2,
        ),
      );
      yield { type: 'done', metrics, session: this.#telemetry.record(request.buildId, metrics) };
    } catch (error) {
      if (signal.aborted) return;
      yield { type: 'error', message: errorMessage(error) };
    } finally {
      lease.release();
    }
  }

  async *#generate(
    engine: InferenceEngine,
    request: GenerationRequest,
    budget: number | null,
    trace: GenerationTrace,
    signal: AbortSignal,
  ): AsyncGenerator<ChatEvent> {
    let thinking = '';
    let thinkingTokens = 0;
    const cut = new AbortController();
    const combined = AbortSignal.any([signal, cut.signal]);
    try {
      for await (const chunk of engine.generate(request, combined)) {
        if (chunk.type === 'usage') {
          trace.usage(chunk);
          continue;
        }
        trace.token(chunk.kind, performance.now());
        yield chunk;
        if (chunk.kind !== 'thinking' || budget === null) continue;
        thinking += chunk.text;
        thinkingTokens += 1;
        if (thinkingTokens >= budget) {
          cut.abort();
          break;
        }
      }
    } catch (error) {
      if (!cut.signal.aborted) throw error;
    }
    if (!cut.signal.aborted) return;

    // Le flux coupé n'a pas envoyé son bilan : on compte ce que l'on a reçu.
    trace.usage({
      promptTokens: 0,
      cachedPromptTokens: 0,
      outputTokens: thinkingTokens,
      finishReason: 'budget',
    });
    yield { type: 'budget', tokens: thinkingTokens };
    const resumed: GenerationRequest = {
      ...request,
      resumeAfterThinking: `${thinking.trimEnd()}\n\n${this.#prompts.budgetReached}`,
      sampling: { ...request.sampling, maxTokens: Math.max(1, request.sampling.maxTokens - thinkingTokens) },
    };
    for await (const chunk of engine.generate(resumed, signal)) {
      if (chunk.type === 'usage') {
        trace.usage(chunk);
      } else {
        trace.token(chunk.kind, performance.now());
        yield chunk;
      }
    }
  }
}
