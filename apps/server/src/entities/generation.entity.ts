import { percentile, type GenerationMetrics, type TokenKind } from '@lab/shared';

export interface EngineUsage {
  promptTokens: number;
  cachedPromptTokens: number;
  outputTokens: number;
  finishReason: string;
  /** Durées mesurées par le moteur lui-même, quand il les fournit. */
  prefillMs?: number;
}

/**
 * Chronologie d'une génération, mesurée côté application : elle inclut donc l'attente en file
 * et le réseau local, comme le ressent l'utilisateur.
 */
export class GenerationTrace {
  readonly #startedAt: number;
  readonly #arrivals: number[] = [];
  #thinkingTokens = 0;
  #usage: EngineUsage | null = null;
  #endedAt: number | null = null;

  constructor(startedAt: number) {
    this.#startedAt = startedAt;
  }

  get tokens(): number {
    return this.#arrivals.length;
  }

  get firstTokenMs(): number | null {
    const first = this.#arrivals[0];
    return first === undefined ? null : first - this.#startedAt;
  }

  token(kind: TokenKind, now: number): void {
    this.#arrivals.push(now);
    if (kind === 'thinking') this.#thinkingTokens += 1;
  }

  /** Une génération reprise après un budget de réflexion arrive en deux morceaux : on additionne les sorties. */
  usage(usage: EngineUsage): void {
    const previous = this.#usage;
    this.#usage = previous
      ? {
          ...usage,
          // Coupé avant son bilan, le premier morceau ignore la taille du prompt : on la déduit du second.
          promptTokens: previous.promptTokens || Math.max(0, usage.promptTokens - previous.outputTokens),
          cachedPromptTokens: previous.cachedPromptTokens,
          outputTokens: previous.outputTokens + usage.outputTokens,
          ...(previous.prefillMs === undefined ? {} : { prefillMs: previous.prefillMs }),
        }
      : usage;
  }

  end(now: number): void {
    this.#endedAt = now;
  }

  metrics(theoreticalTokensPerSecond: number): GenerationMetrics {
    const first = this.#arrivals[0];
    const last = this.#arrivals.at(-1);
    const endedAt = this.#endedAt ?? last ?? this.#startedAt;
    const usage = this.#usage;
    // Le moteur peut regrouper plusieurs tokens par message : son décompte fait foi.
    const outputTokens = usage?.outputTokens ?? this.#arrivals.length;
    const ttftMs = (first ?? endedAt) - this.#startedAt;
    const decodeMs = first !== undefined && last !== undefined ? last - first : 0;
    const gaps = this.#arrivals.slice(1).map((time, index) => time - (this.#arrivals[index] ?? time));
    const promptTokens = usage?.promptTokens ?? 0;
    const computedPromptTokens = Math.max(0, promptTokens - (usage?.cachedPromptTokens ?? 0));
    const prefillMs = usage?.prefillMs ?? ttftMs;
    return {
      promptTokens,
      cachedPromptTokens: usage?.cachedPromptTokens ?? 0,
      outputTokens,
      thinkingTokens: this.#thinkingTokens,
      ttftMs,
      totalMs: endedAt - this.#startedAt,
      decodeTokensPerSecond: decodeMs > 0 && outputTokens > 1 ? ((outputTokens - 1) * 1000) / decodeMs : null,
      prefillTokensPerSecond:
        prefillMs > 0 && computedPromptTokens > 0 ? (computedPromptTokens * 1000) / prefillMs : null,
      theoreticalTokensPerSecond,
      interTokenP50Ms: percentile(gaps, 50),
      interTokenP95Ms: percentile(gaps, 95),
      finishReason: usage?.finishReason ?? 'inconnu',
    };
  }
}
