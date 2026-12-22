import { sameEngineSettings, type EnginePhase, type EngineSettings, type EngineStatus } from '@lab/shared';

const TRANSITIONS: Record<EnginePhase, readonly EnginePhase[]> = {
  idle: ['starting'],
  starting: ['ready', 'failed', 'stopping'],
  ready: ['stopping', 'failed'],
  stopping: ['idle', 'failed'],
  failed: ['starting', 'idle'],
};

/** Cycle de vie du seul moteur chargé : 24 Go de mémoire unifiée ne laissent pas la place pour deux. */
export class EngineSession {
  #status: EngineStatus = { phase: 'idle', buildId: null, settings: null, loadMs: null, message: null };

  get status(): EngineStatus {
    return this.#status;
  }

  serves(buildId: string, settings: EngineSettings): boolean {
    return (
      this.#status.phase === 'ready' &&
      this.#status.buildId === buildId &&
      this.#status.settings !== null &&
      sameEngineSettings(this.#status.settings, settings)
    );
  }

  start(buildId: string, settings: EngineSettings): void {
    this.#move('starting', { buildId, settings, loadMs: null, message: null });
  }

  ready(loadMs: number): void {
    this.#move('ready', { loadMs });
  }

  stopping(): void {
    this.#move('stopping', {});
  }

  stopped(): void {
    this.#move('idle', { buildId: null, settings: null, loadMs: null, message: null });
  }

  fail(message: string): void {
    this.#move('failed', { message });
  }

  #move(phase: EnginePhase, patch: Partial<EngineStatus>): void {
    if (!TRANSITIONS[this.#status.phase].includes(phase)) {
      throw new Error(`Transition de moteur interdite : ${this.#status.phase} vers ${phase}`);
    }
    this.#status = { ...this.#status, ...patch, phase };
  }
}
