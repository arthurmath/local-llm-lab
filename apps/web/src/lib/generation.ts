import type {
  ChatEvent,
  ChatRequest,
  GenerationMetrics,
  SessionLatency,
  TokenAlternative,
  TokenKind,
} from '@lab/shared';
import { ApiError, streamEvents } from './api.ts';

export interface GeneratedToken {
  kind: TokenKind;
  text: string;
  logprob?: number;
  alternatives?: TokenAlternative[];
}

export interface Generation {
  /** `loading` : le moteur se charge. `waiting` : le prompt est en cours de lecture, aucun token reçu. */
  phase: 'loading' | 'waiting' | 'streaming' | 'done' | 'stopped' | 'error';
  tokens: GeneratedToken[];
  metrics: GenerationMetrics | null;
  session: SessionLatency | null;
  /** Nombre de tokens de réflexion au moment où le budget l'a coupée. */
  cutAt: number | null;
  error: string | null;
}

export const NEW_GENERATION: Generation = {
  phase: 'loading',
  tokens: [],
  metrics: null,
  session: null,
  cutAt: null,
  error: null,
};

export const isRunning = (generation: Generation): boolean =>
  generation.phase === 'loading' || generation.phase === 'waiting' || generation.phase === 'streaming';

export function applyEvents(generation: Generation, events: readonly ChatEvent[]): Generation {
  if (events.length === 0) return generation;
  const next = { ...generation, tokens: [...generation.tokens] };
  for (const event of events) {
    switch (event.type) {
      case 'engine':
        next.phase = 'waiting';
        break;
      case 'token': {
        next.phase = 'streaming';
        next.tokens.push(event);
        break;
      }
      case 'budget':
        next.cutAt = event.tokens;
        break;
      case 'done':
        next.phase = 'done';
        next.metrics = event.metrics;
        next.session = event.session;
        break;
      case 'error':
        next.phase = 'error';
        next.error = event.message;
        break;
    }
  }
  return next;
}

export function textOf(generation: Generation, kind: TokenKind): string {
  let text = '';
  for (const token of generation.tokens) if (token.kind === kind) text += token.text;
  return text;
}

/** Regrouper les tokens évite un rendu React par token : l'affichage ne doit pas freiner la mesure. */
const FLUSH_MS = 40;

/** Lance une génération et rend son état final. Ne lève jamais : les erreurs font partie de l'état. */
export async function runGeneration(
  request: ChatRequest,
  signal: AbortSignal,
  onChange: (generation: Generation) => void,
): Promise<Generation> {
  let current = NEW_GENERATION;
  let pending: ChatEvent[] = [];
  const flush = () => {
    if (pending.length === 0) return;
    current = applyEvents(current, pending);
    pending = [];
    onChange(current);
  };
  onChange(current);
  const timer = setInterval(flush, FLUSH_MS);
  try {
    for await (const event of streamEvents<ChatEvent>('/api/chat', signal, request)) pending.push(event);
    flush();
    if (isRunning(current)) throw new ApiError('Le flux s’est interrompu avant la fin de la réponse.');
  } catch (error) {
    flush();
    current = signal.aborted
      ? { ...current, phase: 'stopped' }
      : { ...current, phase: 'error', error: error instanceof Error ? error.message : String(error) };
    onChange(current);
  } finally {
    clearInterval(timer);
  }
  return current;
}
