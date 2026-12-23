import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EngineName } from '@lab/shared';
import { readConfig } from './config.ts';
import { createApp } from './http/app.ts';
import { FileBenchmarkRepository } from './infra/benchmark.repository.ts';
import { OllamaEngine } from './infra/ollama.engine.ts';
import { SimulatedEngine, SimulatedProbe } from './infra/simulated.engine.ts';
import { MacSystemProbe } from './infra/system.probe.ts';
import { VllmEngine } from './infra/vllm.engine.ts';
import { MODELS } from './models/index.ts';
import { BenchmarkService } from './services/benchmark.service.ts';
import { CatalogService } from './services/catalog.service.ts';
import { ChatService } from './services/chat.service.ts';
import type { InferenceEngine } from './services/engine.port.ts';
import { EngineService } from './services/engine.service.ts';
import { TelemetryService } from './services/telemetry.service.ts';
import { TokenService } from './services/token.service.ts';

const config = readConfig(process.env);
const simulated = config.LAB_SIMULATED === '1';
const prompt = async (name: string) =>
  (await readFile(new URL(`./prompts/${name}.md`, import.meta.url), 'utf8')).trim();

const adapters: Record<EngineName, InferenceEngine> = simulated
  ? { vllm: new SimulatedEngine('vllm'), ollama: new SimulatedEngine('ollama') }
  : {
      vllm: new VllmEngine({
        command: config.LAB_VLLM_COMMAND,
        port: config.LAB_VLLM_PORT,
        cacheDir: config.LAB_HF_CACHE,
        viewsDir: join(config.LAB_DATA_DIR, 'model-views'),
      }),
      ollama: new OllamaEngine({ command: config.LAB_OLLAMA_COMMAND, port: config.LAB_OLLAMA_PORT }),
    };
const probe = simulated ? new SimulatedProbe() : new MacSystemProbe(config.LAB_BANDWIDTH_GB);
const hardware = await probe.hardware();
const bandwidthBytesPerSecond = hardware.bandwidthBytesPerSecond;
const defaultSystemPrompt = await prompt('assistant');

const catalog = new CatalogService(MODELS);
const engines = new EngineService(adapters, catalog, hardware.gpuBudgetBytes);
const app = await createApp({
  catalog,
  engines,
  adapters,
  chat: new ChatService({
    engines,
    catalog,
    telemetry: new TelemetryService(),
    prompts: { system: defaultSystemPrompt, budgetReached: await prompt('budget-reached') },
    bandwidthBytesPerSecond,
  }),
  tokens: new TokenService(adapters, catalog),
  benchmark: new BenchmarkService({
    engines,
    store: new FileBenchmarkRepository(join(config.LAB_DATA_DIR, 'benchmarks.json')),
    prompt: await prompt('benchmark'),
    bandwidthBytesPerSecond,
  }),
  probe,
  hardware,
  defaultSystemPrompt,
  simulated,
  webDir: config.LAB_WEB_DIR,
  logger: { level: 'warn' },
});

let closing = false;
async function shutdown(): Promise<void> {
  if (closing) return;
  closing = true;
  await engines.stop();
  await app.close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
// Filet de sécurité : un moteur orphelin garderait des gigaoctets de mémoire après un plantage.
process.on('exit', () => {
  for (const adapter of Object.values(adapters)) adapter.killNow();
});

await app.listen({ port: config.LAB_PORT, host: '127.0.0.1' });
console.log(`Local LLM Lab : http://localhost:${config.LAB_PORT}${simulated ? ' (moteurs simulés)' : ''}`);
