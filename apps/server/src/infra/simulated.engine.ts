import type { EngineLiveStats, EngineName, EngineSettings, Hardware, SystemStats } from '@lab/shared';
import type { ServableModel } from '../entities/model.entity.ts';
import type {
  EngineChunk,
  GenerationRequest,
  InferenceEngine,
  TokenCounter,
} from '../services/engine.port.ts';
import type { SystemProbe } from '../services/system.port.ts';

const TOKEN_MS = 4;
const LAUNCH_MS = 150;
const ANSWER =
  'Bonjour ! Je suis un moteur **simulé** : mes tokens sont écrits à l’avance, sans GPU ni modèle.';
const THINKING = 'Je relis la question, je cherche une piste, puis je vérifie mon calcul. ';

/**
 * Moteur factice pour les tests de bout en bout. Il respecte le nombre de places simultanées,
 * ce qui suffit à vérifier que la file d'attente se voit bien à l'écran.
 */
export class SimulatedEngine implements InferenceEngine {
  readonly #name: EngineName;
  #slots = 1;
  #running = 0;
  #waiting: (() => void)[] = [];
  #logs: string[] = [];

  constructor(name: EngineName) {
    this.#name = name;
  }

  async launch(model: ServableModel, settings: EngineSettings, signal: AbortSignal): Promise<void> {
    await pause(LAUNCH_MS);
    signal.throwIfAborted();
    this.#slots = settings.maxParallel;
    this.#logs = [`[simulation] ${this.#name} sert ${model.build.ref}`];
  }

  stop(): Promise<void> {
    this.#logs = [];
    return Promise.resolve();
  }

  async *generate(request: GenerationRequest, signal: AbortSignal): AsyncGenerator<EngineChunk> {
    await this.#takeSlot();
    try {
      const { maxTokens } = request.sampling;
      let sent = 0;
      const resumed = request.resumeAfterThinking !== undefined;
      const thinking = request.thinking && !resumed ? words(THINKING.repeat(40)) : [];
      const answer = request.ignoreEndOfSequence ? words(`${ANSWER} `.repeat(200)) : words(ANSWER);
      for (const [kind, tokens] of [
        ['thinking', thinking],
        ['answer', answer],
      ] as const) {
        for (const text of tokens) {
          if (sent >= maxTokens) break;
          await pause(TOKEN_MS);
          signal.throwIfAborted();
          sent += 1;
          yield { type: 'token', kind, text, ...(request.topLogprobs > 0 ? probabilities(text, sent) : {}) };
        }
      }
      yield {
        type: 'usage',
        promptTokens: 24,
        cachedPromptTokens: 0,
        outputTokens: sent,
        finishReason: sent >= maxTokens ? 'length' : 'stop',
      };
    } finally {
      this.#running -= 1;
      this.#waiting.shift()?.();
    }
  }

  liveStats(): Promise<EngineLiveStats> {
    return Promise.resolve({
      running: this.#running,
      waiting: this.#waiting.length,
      kvCacheUsage: this.#running / Math.max(1, this.#slots),
      kvCacheTokens: 9152,
      prefixCacheHitRate: null,
    });
  }

  isAvailable(): Promise<boolean> {
    return Promise.resolve(true);
  }

  installedRefs(refs: readonly string[]): Promise<Set<string>> {
    return Promise.resolve(new Set(refs.filter((ref) => !/6bit|8bit/.test(ref))));
  }

  loadTokenizer(): Promise<TokenCounter> {
    return Promise.resolve((text) => words(text).length);
  }

  logs(): string[] {
    return this.#logs;
  }

  killNow(): void {
    // Rien à tuer.
  }

  onCrash(): void {
    // Un simulateur n'a pas de processus qui puisse mourir.
  }

  async #takeSlot(): Promise<void> {
    if (this.#running >= this.#slots) await new Promise<void>((resolve) => this.#waiting.push(resolve));
    this.#running += 1;
  }
}

export class SimulatedProbe implements SystemProbe {
  hardware(): Promise<Hardware> {
    return Promise.resolve({
      chip: 'Apple M5 (simulé)',
      model: 'Mac17,3',
      osVersion: '27.3',
      cpuClusters: [
        { name: 'Super', cores: 4 },
        { name: 'Efficiency', cores: 6 },
      ],
      gpuCores: 10,
      memoryBytes: 25_769_803_776,
      gpuBudgetBytes: 19_069_665_280,
      bandwidthBytesPerSecond: 153e9,
      bandwidthSource: 'apple',
    });
  }

  stats(): Promise<SystemStats> {
    return Promise.resolve({
      gpuUtilization: 0.42,
      gpuMemoryBytes: 9.7e9,
      freeMemoryRatio: 0.5,
      swapUsedBytes: 0,
    });
  }
}

function words(text: string): string[] {
  return text.match(/\s*\S+/g) ?? [];
}

function probabilities(token: string, position: number) {
  const top = 0.35 + 0.6 * Math.abs(Math.sin(position));
  const rest = (1 - top) / 2;
  return {
    logprob: Math.log(top),
    alternatives: [
      { token, logprob: Math.log(top) },
      { token: ' alors', logprob: Math.log(rest * 1.5) },
      { token: ' donc', logprob: Math.log(rest * 0.5) },
    ],
  };
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
