import { describe, type GenerationMetrics, type SessionLatency } from '@lab/shared';

const WINDOW = 200;

/** Garde les dernières latences par modèle : un p95 n'a de sens que sur plusieurs requêtes. */
export class TelemetryService {
  readonly #history = new Map<string, { ttftMs: number; totalMs: number }[]>();

  record(buildId: string, metrics: GenerationMetrics): SessionLatency | null {
    const { ttftMs: ttft, totalMs: total } = metrics;
    const history = [...(this.#history.get(buildId) ?? []), { ttftMs: ttft, totalMs: total }].slice(-WINDOW);
    this.#history.set(buildId, history);
    const ttftMs = describe(history.map((h) => h.ttftMs));
    const totalMs = describe(history.map((h) => h.totalMs));
    return ttftMs && totalMs ? { ttftMs, totalMs } : null;
  }
}
