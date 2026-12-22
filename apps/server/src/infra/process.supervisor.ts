import { spawn, type ChildProcess } from 'node:child_process';
import { createConnection } from 'node:net';
import { AppError } from '../entities/errors.ts';

const LOG_LINES = 400;
const STOP_GRACE_MS = 10_000;

export interface ManagedCommand {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  port: number;
}

/**
 * Lance un moteur dans son propre groupe de processus et garantit qu'il disparaît avec l'application.
 * vLLM crée des sous-processus qui tiennent la mémoire GPU : on signale donc le groupe entier, et lui seul.
 */
export class ProcessSupervisor {
  #child: ChildProcess | null = null;
  #logs: string[] = [];
  #stopping = false;
  #crashListener: (message: string) => void = () => undefined;

  logs(): string[] {
    return this.#logs;
  }

  onCrash(listener: (message: string) => void): void {
    this.#crashListener = listener;
  }

  async start(command: ManagedCommand): Promise<void> {
    if (this.#child) throw new Error(`${command.name} est déjà lancé.`);
    if (await isPortOpen(command.port)) {
      throw new AppError(
        `Le port ${command.port} est déjà pris : un autre ${command.name} tourne peut-être encore. ` +
          `Pour le trouver : lsof -nP -iTCP:${command.port} -sTCP:LISTEN`,
        409,
      );
    }
    this.#logs = [`$ ${command.command} ${command.args.join(' ')}`];
    this.#stopping = false;
    const child = spawn(command.command, command.args, {
      detached: true,
      env: { ...process.env, ...command.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.#child = child;
    child.stdout.on('data', (data: Buffer) => this.#append(data));
    child.stderr.on('data', (data: Buffer) => this.#append(data));
    child.once('error', (error) => {
      this.#logs.push(`Lancement impossible : ${error.message}`);
      this.#child = null;
    });
    child.once('exit', (code, exitSignal) => {
      if (this.#child === child) this.#child = null;
      if (!this.#stopping)
        this.#crashListener(`${command.name} s'est arrêté (${exitSignal ?? `code ${code ?? '?'}`}).`);
    });
  }

  /** Attend que le moteur réponde, et échoue tout de suite avec ses logs s'il meurt avant. */
  async waitUntil(isReady: () => Promise<boolean>, signal: AbortSignal, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      if (!this.#child) throw new AppError(`Le moteur n'a pas démarré. ${this.#lastError()}`, 502);
      if (await isReady().catch(() => false)) return;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new AppError(`Le moteur n'a pas répondu en ${timeoutMs / 1000} s. ${this.#lastError()}`, 504);
  }

  async stop(): Promise<void> {
    const child = this.#child;
    if (child?.pid === undefined) return;
    this.#stopping = true;
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    signalGroup(child.pid, 'SIGTERM');
    const timer = setTimeout(() => signalGroup(child.pid, 'SIGKILL'), STOP_GRACE_MS);
    await exited;
    clearTimeout(timer);
    this.#child = null;
  }

  /** Dernier recours à la sortie du processus Node, où plus rien d'asynchrone ne s'exécute. */
  killNow(): void {
    this.#stopping = true;
    signalGroup(this.#child?.pid, 'SIGKILL');
  }

  #append(data: Buffer): void {
    const lines = data
      .toString()
      .split(/\r?\n|\r/)
      .filter((line) => line.trim() !== '');
    this.#logs = [...this.#logs, ...lines].slice(-LOG_LINES);
  }

  #lastError(): string {
    const lines = this.#logs.filter((line) => /error|exception|not enough|failed/i.test(line));
    return (lines.at(-1) ?? this.#logs.at(-1) ?? '').slice(0, 500);
  }
}

function signalGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, signal);
  } catch (error) {
    // ESRCH : le groupe est déjà parti, c'est le résultat voulu.
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

function isPortOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}
