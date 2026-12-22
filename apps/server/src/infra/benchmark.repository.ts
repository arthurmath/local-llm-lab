import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { BenchmarkRun } from '@lab/shared';
import type { BenchmarkStore } from '../services/benchmark.service.ts';

const KEPT_RUNS = 50;

/** Un fichier JSON suffit : un seul utilisateur, quelques dizaines de mesures. */
export class FileBenchmarkRepository implements BenchmarkStore {
  readonly #path: string;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(path: string) {
    this.#path = path;
  }

  async list(): Promise<BenchmarkRun[]> {
    try {
      return JSON.parse(await readFile(this.#path, 'utf8')) as BenchmarkRun[];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  async add(run: BenchmarkRun): Promise<void> {
    await this.#update((runs) => [run, ...runs].slice(0, KEPT_RUNS));
  }

  async remove(id: string): Promise<void> {
    await this.#update((runs) => runs.filter((run) => run.id !== id));
  }

  async #update(change: (runs: BenchmarkRun[]) => BenchmarkRun[]): Promise<void> {
    const task = this.#queue.then(async () => {
      const next = change(await this.list());
      await mkdir(dirname(this.#path), { recursive: true });
      // Écriture puis renommage : une coupure ne peut pas laisser un fichier à moitié écrit.
      await writeFile(`${this.#path}.tmp`, JSON.stringify(next));
      await rename(`${this.#path}.tmp`, this.#path);
    });
    this.#queue = task.catch(() => undefined);
    await task;
  }
}
