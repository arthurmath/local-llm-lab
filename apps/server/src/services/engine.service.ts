import type { EngineLiveStats, EngineName, EngineSettings, EngineStatus } from '@lab/shared';
import { EngineSession } from '../entities/engine.entity.ts';
import { AppError, errorMessage } from '../entities/errors.ts';
import type { ServableModel } from '../entities/model.entity.ts';
import type { CatalogService } from './catalog.service.ts';
import type { InferenceEngine } from './engine.port.ts';

export interface EngineLease {
  engine: InferenceEngine;
  model: ServableModel;
  release: () => void;
}

/** Charge un moteur à la fois et empêche d'en changer pendant qu'une génération l'utilise. */
export class EngineService {
  readonly #engines: Record<EngineName, InferenceEngine>;
  readonly #catalog: CatalogService;
  readonly #gpuBudgetBytes: number;
  readonly #session = new EngineSession();
  #active: InferenceEngine | null = null;
  #leases = 0;
  #queue: Promise<unknown> = Promise.resolve();
  #launch: AbortController | null = null;

  constructor(engines: Record<EngineName, InferenceEngine>, catalog: CatalogService, gpuBudgetBytes: number) {
    this.#engines = engines;
    this.#catalog = catalog;
    this.#gpuBudgetBytes = gpuBudgetBytes;
    for (const engine of Object.values(engines)) {
      engine.onCrash((message) => {
        if (engine !== this.#active || this.#session.status.phase !== 'ready') return;
        this.#session.fail(message);
        this.#active = null;
      });
    }
  }

  get status(): EngineStatus {
    return this.#session.status;
  }

  get logs(): string[] {
    const engine = this.#active ?? this.#engineOf(this.status.buildId);
    return engine?.logs() ?? [];
  }

  async liveStats(): Promise<EngineLiveStats | null> {
    return this.status.phase === 'ready' && this.#active ? this.#active.liveStats() : null;
  }

  /** Réserve le moteur demandé, en le chargeant si besoin. L'appelant doit libérer le bail. */
  async acquire(buildId: string, settings: EngineSettings): Promise<EngineLease> {
    return this.#exclusive(async () => {
      const model = this.#catalog.servable(buildId);
      if (!this.#session.serves(buildId, settings)) {
        if (this.#leases > 0) {
          throw new AppError(
            'Le moteur génère déjà une réponse avec d’autres réglages. Attends la fin ou arrête-la.',
            409,
          );
        }
        await this.#replace(model, settings);
      }
      const engine = this.#engines[model.build.engine];
      this.#leases += 1;
      let released = false;
      return {
        engine,
        model,
        release: () => {
          if (released) return;
          released = true;
          this.#leases -= 1;
        },
      };
    });
  }

  async stop(): Promise<void> {
    // Un chargement en cours occupe la file : il faut l'interrompre avant d'attendre son tour.
    this.#launch?.abort();
    await this.#exclusive(() => this.#shutdown());
  }

  async #replace(model: ServableModel, settings: EngineSettings): Promise<void> {
    const required = model.requiredBytes(settings);
    if (required > this.#gpuBudgetBytes) {
      throw new AppError(
        `Ces réglages demandent ${gb(required)} Go alors que le GPU dispose de ${gb(this.#gpuBudgetBytes)} Go. ` +
          'Réduis le contexte, le parallélisme ou le KV cache.',
      );
    }
    await this.#shutdown();
    const engine = this.#engines[model.build.engine];
    const launch = new AbortController();
    this.#launch = launch;
    this.#session.start(model.build.id, settings);
    this.#active = engine;
    const startedAt = performance.now();
    try {
      await engine.launch(model, settings, launch.signal);
      this.#session.ready(performance.now() - startedAt);
    } catch (error) {
      await engine.stop();
      this.#active = null;
      if (launch.signal.aborted) {
        // Une annulation voulue n'est pas une panne : le moteur redevient simplement libre.
        this.#session.stopping();
        this.#session.stopped();
        throw new AppError('Chargement annulé.', 409, { cause: error });
      }
      this.#session.fail(errorMessage(error));
      throw new AppError(errorMessage(error), 502, { cause: error });
    } finally {
      this.#launch = null;
    }
  }

  async #shutdown(): Promise<void> {
    if (this.#active && this.status.phase === 'ready') {
      this.#session.stopping();
      await this.#active.stop();
      this.#active = null;
      this.#session.stopped();
    }
  }

  #engineOf(buildId: string | null): InferenceEngine | null {
    return buildId ? this.#engines[this.#catalog.servable(buildId).build.engine] : null;
  }

  async #exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task);
    this.#queue = run.catch(() => undefined);
    return run;
  }
}

function gb(bytes: number): string {
  return (bytes / 1e9).toFixed(1).replace('.', ',');
}
