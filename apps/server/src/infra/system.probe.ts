import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Hardware, SystemStats } from '@lab/shared';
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

export class MacSystemProbe implements SystemProbe {
  readonly #bandwidthOverrideGb: number | undefined;

  constructor(bandwidthOverrideGb?: number) {
    this.#bandwidthOverrideGb = bandwidthOverrideGb;
  }

  async hardware(): Promise<Hardware> {
    const [chip, memory, budget, accelerator] = await Promise.all([
      output('sysctl', ['-n', 'machdep.cpu.brand_string']),
      output('sysctl', ['-n', 'hw.memsize']),
      output('osascript', ['-l', 'JavaScript', '-e', GPU_BUDGET_SCRIPT]),
      output('ioreg', ['-r', '-d', '1', '-c', 'IOAccelerator']),
    ]);
    const memoryBytes = Number(memory);
    if (!chip || !Number.isFinite(memoryBytes) || memoryBytes <= 0) {
      throw new Error('Impossible de lire les caractéristiques de la machine (sysctl).');
    }
    const known = APPLE_BANDWIDTH_GB[chip];
    return {
      chip,
      gpuCores: numberIn(accelerator, /"gpu-core-count" = (\d+)/),
      memoryBytes,
      // Sans réponse de Metal, 74 % est la part observée sur les Mac de 24 Go.
      gpuBudgetBytes: Number(budget) || memoryBytes * 0.74,
      bandwidthBytesPerSecond: (this.#bandwidthOverrideGb ?? known ?? FALLBACK_BANDWIDTH_GB) * 1e9,
      bandwidthSource: this.#bandwidthOverrideGb ? 'env' : known ? 'apple' : 'fallback',
    };
  }

  async stats(): Promise<SystemStats> {
    const [accelerator, sysctl] = await Promise.all([
      output('ioreg', ['-r', '-d', '1', '-c', 'IOAccelerator']),
      output('sysctl', ['kern.memorystatus_level', 'vm.swapusage']),
    ]);
    return parseSystemStats(accelerator, sysctl);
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
