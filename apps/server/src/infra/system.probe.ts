import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { CpuCluster, Hardware, SystemStats } from '@lab/shared';
import type { SystemProbe } from '../services/system.port.ts';

const run = promisify(execFile);

/** Bande passante mémoire annoncée par Apple, en Go/s. C'est elle qui borne la vitesse de génération. */
const APPLE_BANDWIDTH_GB: Record<string, number> = {
  'Apple M1': 68,
  'Apple M1 Pro': 200,
  'Apple M1 Max': 400,
  'Apple M2': 100,
  'Apple M2 Pro': 200,
  'Apple M2 Max': 400,
  'Apple M3': 100,
  'Apple M3 Pro': 150,
  'Apple M4': 120,
  'Apple M4 Pro': 273,
  'Apple M5': 153,
};
const FALLBACK_BANDWIDTH_GB = 100;

const GPU_BUDGET_SCRIPT =
  'ObjC.import("Metal"); String(Number($.MTLCreateSystemDefaultDevice().recommendedMaxWorkingSetSize))';

/** Sous la seconde du flux live, pour que chaque client reçoive quand même une mesure fraîche. */
const SHARED_READ_MS = 500;
/** macOS renvoie 0 % à qui relit le compteur moins de 10 ms environ après un autre lecteur. */
const ZERO_CONFIRM_MS = 60;

/** Les puces Apple ont deux groupes de cœurs, du plus rapide au plus économe. */
const CPU_CLUSTER_KEYS = [0, 1].flatMap((level) => [
  `hw.perflevel${level}.name`,
  `hw.perflevel${level}.physicalcpu`,
]);

type CommandReader = (command: string, args: string[]) => Promise<string>;

export class MacSystemProbe implements SystemProbe {
  readonly #bandwidthOverrideGb: number | undefined;
  readonly #read: CommandReader;
  #shared: { startedAt: number; stats: Promise<SystemStats> } | null = null;

  constructor(bandwidthOverrideGb?: number, read: CommandReader = output) {
    this.#bandwidthOverrideGb = bandwidthOverrideGb;
    this.#read = read;
  }

  async hardware(): Promise<Hardware> {
    const [chip, memory, budget, accelerator, model, osVersion, cpu] = await Promise.all([
      this.#read('sysctl', ['-n', 'machdep.cpu.brand_string']),
      this.#read('sysctl', ['-n', 'hw.memsize']),
      this.#read('osascript', ['-l', 'JavaScript', '-e', GPU_BUDGET_SCRIPT]),
      this.#accelerator(),
      this.#read('sysctl', ['-n', 'hw.model']),
      this.#read('sw_vers', ['-productVersion']),
      this.#read('sysctl', CPU_CLUSTER_KEYS),
    ]);
    const memoryBytes = Number(memory);
    if (!chip || !Number.isFinite(memoryBytes) || memoryBytes <= 0) {
      throw new Error('Impossible de lire les caractéristiques de la machine (sysctl).');
    }
    const known = APPLE_BANDWIDTH_GB[chip];
    return {
      chip,
      model: model || null,
      osVersion: osVersion || null,
      cpuClusters: parseCpuClusters(cpu),
      gpuCores: numberIn(accelerator, /"gpu-core-count" = (\d+)/),
      memoryBytes,
      // Sans réponse de Metal, 74 % est la part observée sur les Mac de 24 Go.
      gpuBudgetBytes: Number(budget) || memoryBytes * 0.74,
      bandwidthBytesPerSecond: (this.#bandwidthOverrideGb ?? known ?? FALLBACK_BANDWIDTH_GB) * 1e9,
      bandwidthSource: this.#bandwidthOverrideGb ? 'env' : known ? 'apple' : 'fallback',
    };
  }

  /** Une seule lecture pour tous les onglets ouverts : simultanées, elles se voleraient le compteur GPU. */
  stats(): Promise<SystemStats> {
    const now = Date.now();
    if (!this.#shared || now - this.#shared.startedAt >= SHARED_READ_MS) {
      this.#shared = { startedAt: now, stats: this.#measure() };
    }
    return this.#shared.stats;
  }

  async #measure(): Promise<SystemStats> {
    const [accelerator, sysctl] = await Promise.all([
      this.#accelerator(),
      this.#read('sysctl', ['kern.memorystatus_level', 'vm.swapusage']),
    ]);
    const stats = parseSystemStats(accelerator, sysctl);
    if (stats.gpuUtilization !== 0) return stats;
    // Un autre outil (Stats, Moniteur d'activité) a pu lire juste avant : un vrai 0 % se confirme.
    await new Promise((resolve) => setTimeout(resolve, ZERO_CONFIRM_MS));
    return parseSystemStats(await this.#accelerator(), sysctl);
  }

  #accelerator(): Promise<string> {
    return this.#read('ioreg', ['-r', '-d', '1', '-c', 'IOAccelerator']);
  }
}

export function parseSystemStats(accelerator: string, sysctl: string): SystemStats {
  const utilization = numberIn(accelerator, /"Device Utilization %"=(\d+)/);
  const freePercent = numberIn(sysctl, /memorystatus_level: (\d+)/);
  const swapMb = numberIn(sysctl, /used = ([\d.]+)M/);
  return {
    gpuUtilization: utilization === null ? null : utilization / 100,
    gpuMemoryBytes: numberIn(accelerator, /"In use system memory"=(\d+)/),
    freeMemoryRatio: freePercent === null ? null : freePercent / 100,
    swapUsedBytes: swapMb === null ? null : swapMb * 1024 * 1024,
  };
}

export function parseCpuClusters(sysctl: string): CpuCluster[] | null {
  const clusters = [0, 1].flatMap((level) => {
    const name = new RegExp(`perflevel${level}\\.name: (.+)`).exec(sysctl)?.[1];
    const cores = numberIn(sysctl, new RegExp(`perflevel${level}\\.physicalcpu: (\\d+)`));
    return name && cores ? [{ name, cores }] : [];
  });
  return clusters.length > 0 ? clusters : null;
}

function numberIn(text: string, pattern: RegExp): number | null {
  const match = pattern.exec(text)?.[1];
  return match === undefined ? null : Number(match);
}

/** Une sonde absente ne doit pas couper l'affichage : la valeur correspondante devient simplement inconnue. */
async function output(command: string, args: string[]): Promise<string> {
  try {
    return (await run(command, args, { maxBuffer: 4 * 1024 * 1024 })).stdout.trim();
  } catch (error) {
    console.warn(`Sonde système indisponible : ${command}`, error);
    return '';
  }
}
