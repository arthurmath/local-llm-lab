import type {
  BenchmarkEvent,
  BenchmarkRequest,
  BenchmarkRun,
  CatalogResponse,
  LevelResult,
  RequestTrace,
} from '@lab/shared';
import { streamEvents } from './api.ts';
import { findBuild } from './preferences.ts';

export interface BenchmarkProgress {
  phase: 'loading' | 'running' | 'done' | 'stopped' | 'error';
  concurrency: number | null;
  traces: RequestTrace[];
  levels: LevelResult[];
  run: BenchmarkRun | null;
  error: string | null;
}

export const NEW_BENCHMARK: BenchmarkProgress = {
  phase: 'loading',
  concurrency: null,
  traces: [],
  levels: [],
  run: null,
  error: null,
};

export function applyBenchmarkEvent(progress: BenchmarkProgress, event: BenchmarkEvent): BenchmarkProgress {
  switch (event.type) {
    case 'engine':
      return { ...progress, phase: 'running' };
    case 'level-start':
      return { ...progress, concurrency: event.concurrency, traces: [] };
    case 'progress':
      return { ...progress, concurrency: event.concurrency, traces: event.traces };
    case 'level-done':
      return { ...progress, traces: event.result.traces, levels: [...progress.levels, event.result] };
    case 'done':
      return { ...progress, phase: 'done', run: event.run };
    case 'error':
      return { ...progress, phase: 'error', error: event.message };
  }
}

export async function runBenchmark(
  request: BenchmarkRequest,
  signal: AbortSignal,
  onChange: (progress: BenchmarkProgress) => void,
): Promise<BenchmarkProgress> {
  let current = NEW_BENCHMARK;
  const update = (next: BenchmarkProgress) => {
    current = next;
    onChange(next);
  };
  update(current);
  try {
    for await (const event of streamEvents<BenchmarkEvent>('/api/benchmarks', signal, request)) {
      update(applyBenchmarkEvent(current, event));
    }
    if (current.phase === 'loading' || current.phase === 'running') {
      update({ ...current, phase: 'error', error: 'Le test s’est interrompu avant la fin.' });
    }
  } catch (error) {
    update(
      signal.aborted
        ? { ...current, phase: 'stopped' }
        : { ...current, phase: 'error', error: error instanceof Error ? error.message : String(error) },
    );
  }
  return current;
}

/**
 * Essais affichés sans choix de l'utilisateur : le plus récent face au dernier de l'autre moteur, de préférence
 * sur le même modèle pour que seul le moteur change. `runs` va du plus récent au plus ancien.
 */
export function defaultComparison(catalog: CatalogResponse, runs: readonly BenchmarkRun[]): BenchmarkRun[] {
  const [latest] = runs;
  if (!latest) return [];
  const reference = findBuild(catalog, latest.buildId);
  if (!reference) return [latest];
  const rivals = runs.flatMap((run) => {
    const found = findBuild(catalog, run.buildId);
    return found && found.build.engine !== reference.build.engine ? [{ run, modelId: found.model.id }] : [];
  });
  const rival = rivals.find(({ modelId }) => modelId === reference.model.id) ?? rivals[0];
  return rival ? [latest, rival.run] : [latest];
}

/** Marge : le prompt du test est calibré à quelques tokens près. */
const PROMPT_OVERHEAD_TOKENS = 32;

/** Plus petit contexte, par pas de 256, qui contient une requête du test : Ollama le réserve pour chaque place. */
export function contextFor(promptTokens: number, outputTokens: number): number {
  return Math.max(512, Math.ceil((promptTokens + outputTokens + PROMPT_OVERHEAD_TOKENS) / 256) * 256);
}
