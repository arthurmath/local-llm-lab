import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ENGINE_SETTINGS, type BenchmarkRun } from '@lab/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileBenchmarkRepository } from '../../src/infra/benchmark.repository.ts';
import { findSnapshot, loadablePath } from '../../src/infra/hf-cache.ts';
import { OllamaEngine } from '../../src/infra/ollama.engine.ts';
import { ggufTokenizerJson } from '../../src/infra/tokenizer.ts';
import { VllmEngine } from '../../src/infra/vllm.engine.ts';
import { ggufFile, tinyTokenizer } from '../fixtures/gguf.ts';
import {
  catalog,
  collect,
  generationRequest,
  OLLAMA_GLM,
  OLLAMA_MINISTRAL,
  VLLM_MINISTRAL,
} from '../helpers.ts';

const fake = (name: string) => fileURLToPath(new URL(`../fixtures/fake-${name}.ts`, import.meta.url));
const never = new AbortController().signal;
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'lab-'));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (typeof address !== 'object' || !address) throw new Error('Aucun port libre.');
  return address.port;
}

/** Reproduit le cache Hugging Face d'un modèle, avec l'index de poids voulu. */
async function fakeSnapshot(repo: string, files: Record<string, string>): Promise<string> {
  const root = join(directory, `models--${repo.replaceAll('/', '--')}`);
  const snapshot = join(root, 'snapshots', 'abc');
  await mkdir(join(root, 'refs'), { recursive: true });
  await mkdir(snapshot, { recursive: true });
  await writeFile(join(root, 'refs', 'main'), 'abc');
  await Promise.all(Object.entries(files).map(([name, content]) => writeFile(join(snapshot, name), content)));
  return snapshot;
}

describe('VllmEngine', () => {
  const model = catalog.servable(VLLM_MINISTRAL);
  const engineOn = (port: number) =>
    new VllmEngine({ command: fake('vllm'), port, cacheDir: directory, viewsDir: join(directory, 'views') });

  it('lance le serveur, génère, lit ses métriques puis l’arrête', async () => {
    await fakeSnapshot(model.build.ref, { 'model.safetensors': 'poids' });
    const port = await freePort();
    const engine = engineOn(port);
    await engine.launch(model, DEFAULT_ENGINE_SETTINGS, never);
    try {
      const chunks = await collect(engine.generate(generationRequest(VLLM_MINISTRAL), never));
      expect(chunks[0]).toMatchObject({ kind: 'answer', text: 'Bon' });
      expect(chunks.at(-1)).toMatchObject({ type: 'usage', outputTokens: 8 });
      expect(await engine.liveStats()).toMatchObject({ running: 2, kvCacheTokens: 9152 });
      const refused = generationRequest(VLLM_MINISTRAL, { systemPrompt: 'refuse-moi' });
      await expect(collect(engine.generate(refused, never))).rejects.toThrow('prompt trop long');
    } finally {
      await engine.stop();
    }
    await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
  });

  it('prévient quand le processus meurt tout seul', async () => {
    await fakeSnapshot(model.build.ref, { 'model.safetensors': 'poids' });
    const engine = engineOn(await freePort());
    const crashed = new Promise<string>((resolve) => engine.onCrash(resolve));
    await engine.launch(model, DEFAULT_ENGINE_SETTINGS, never);
    const fatal = generationRequest(VLLM_MINISTRAL, { systemPrompt: 'meurs' });
    await expect(collect(engine.generate(fatal, never))).rejects.toThrow('arrêté avant la fin');
    expect(await crashed).toContain('code 3');
  });

  it('explique un manque de mémoire au lieu de montrer la trace Python', async () => {
    vi.stubEnv('FAKE_VLLM', 'out-of-memory');
    await fakeSnapshot(model.build.ref, { 'model.safetensors': 'poids' });
    const launch = engineOn(await freePort()).launch(model, DEFAULT_ENGINE_SETTINGS, never);
    await expect(launch).rejects.toThrow('Baisse la réserve de KV cache');
  });

  it('dit quelle commande lancer quand le modèle manque', async () => {
    const launch = engineOn(await freePort()).launch(model, DEFAULT_ENGINE_SETTINGS, never);
    await expect(launch).rejects.toThrow(model.build.installCommand);
  });

  it('compte les tokens sans démarrer, avec le tokenizer téléchargé', async () => {
    const engine = engineOn(1);
    expect(await engine.loadTokenizer(model.build.ref)).toBeNull();
    await fakeSnapshot(model.build.ref, {
      'model.safetensors': 'poids',
      'tokenizer.json': JSON.stringify(ggufTokenizerJson(new Map(Object.entries(tinyTokenizer)))),
      'tokenizer_config.json': '{}',
    });
    expect((await engine.loadTokenizer(model.build.ref))?.('abc')).toBe(2);
  });

  it('refuse de démarrer sur un port déjà pris', async () => {
    await fakeSnapshot(model.build.ref, { 'model.safetensors': 'poids' });
    const squatter = createServer();
    const port = await freePort();
    await new Promise<void>((resolve) => squatter.listen(port, '127.0.0.1', resolve));
    try {
      await expect(engineOn(port).launch(model, DEFAULT_ENGINE_SETTINGS, never)).rejects.toThrow('déjà pris');
    } finally {
      await new Promise((resolve) => squatter.close(resolve));
    }
  });
});

describe('OllamaEngine', () => {
  it('passe les réglages par l’environnement, génère, reprend une réflexion et s’arrête', async () => {
    const port = await freePort();
    const engine = new OllamaEngine({ command: fake('ollama'), port, modelsDir: directory });
    const settings = {
      ...DEFAULT_ENGINE_SETTINGS,
      maxParallel: 3,
      kvCacheType: 'q4_0' as const,
      contextTokens: 1000,
    };
    await engine.launch(catalog.servable(OLLAMA_MINISTRAL), settings, never);
    try {
      expect(engine.logs().join('\n')).toContain('parallel=3 kv=q4_0');
      const chunks = await collect(engine.generate(generationRequest(OLLAMA_MINISTRAL), never));
      expect(chunks.at(-1)).toMatchObject({ type: 'usage', promptTokens: 562 });
      const resumed = generationRequest(OLLAMA_GLM, { resumeAfterThinking: 'brouillon' });
      expect(await collect(engine.generate(resumed, never))).toContainEqual(
        expect.objectContaining({ kind: 'answer', text: 'repris' }),
      );
      expect(await engine.liveStats()).toMatchObject({ running: 0, waiting: 0, kvCacheTokens: 3 * 2048 });
    } finally {
      await engine.stop();
    }
    await expect(fetch(`http://127.0.0.1:${port}/api/version`)).rejects.toThrow();
  });

  it('compte les tokens sans démarrer, avec le vocabulaire du GGUF', async () => {
    const engine = new OllamaEngine({ command: 'ollama', port: 1, modelsDir: directory });
    expect(await engine.loadTokenizer('ministral-3:14b')).toBeNull();
    const manifests = join(directory, 'manifests/registry.ollama.ai/library/ministral-3');
    await mkdir(manifests, { recursive: true });
    await mkdir(join(directory, 'blobs'));
    const layers = [{ mediaType: 'application/vnd.ollama.image.model', digest: 'sha256:abc' }];
    await writeFile(join(manifests, '14b'), JSON.stringify({ layers }));
    await writeFile(join(directory, 'blobs', 'sha256-abc'), ggufFile(tinyTokenizer));
    const count = await engine.loadTokenizer('ministral-3:14b');
    // « ab » fusionne, « c » reste seul, et le token de contrôle compte pour un.
    expect(count?.('abc<fin>')).toBe(3);
    expect(count?.('')).toBe(0);
  });

  it('retrouve les modèles installés, officiels ou venus de Hugging Face', async () => {
    const manifests = join(directory, 'manifests');
    await mkdir(join(manifests, 'registry.ollama.ai/library/ministral-3'), { recursive: true });
    await writeFile(join(manifests, 'registry.ollama.ai/library/ministral-3/14b'), '{}');
    await mkdir(join(manifests, 'hf.co/unsloth/GLM-4.7-Flash-GGUF'), { recursive: true });
    await writeFile(join(manifests, 'hf.co/unsloth/GLM-4.7-Flash-GGUF/UD-IQ3_XXS'), '{}');
    const engine = new OllamaEngine({ command: 'ollama', port: 1, modelsDir: directory });
    const refs = ['ministral-3:14b', 'hf.co/unsloth/GLM-4.7-Flash-GGUF:UD-IQ3_XXS', 'absent:1b'];
    expect([...(await engine.installedRefs(refs))]).toEqual(refs.slice(0, 2));
  });
});

describe('cache Hugging Face', () => {
  const index = (...shards: string[]) =>
    JSON.stringify({ weight_map: Object.fromEntries(shards.map((shard, i) => [`poids.${i}`, shard])) });

  it('rend le dossier d’origine quand l’index est juste', async () => {
    const snapshot = await fakeSnapshot('a/b', {
      'm.safetensors': '',
      'model.safetensors.index.json': index('m.safetensors'),
    });
    expect(await findSnapshot(directory, 'a/b')).toBe(snapshot);
    expect(await loadablePath(snapshot, join(directory, 'views'), 'v')).toBe(snapshot);
  });

  it('présente une vue sans l’index quand il cite des fichiers absents', async () => {
    const snapshot = await fakeSnapshot('a/b', {
      'm.safetensors': '',
      'config.json': '{}',
      'model.safetensors.index.json': index('m.safetensors', 'absent.safetensors'),
    });
    const view = await loadablePath(snapshot, join(directory, 'views'), 'v');
    expect(view).not.toBe(snapshot);
    expect((await readdir(view)).sort()).toEqual(['config.json', 'm.safetensors']);
  });

  it('tient un téléchargement sans poids pour absent', async () => {
    await fakeSnapshot('a/b', { 'config.json': '{}' });
    expect(await findSnapshot(directory, 'a/b')).toBeNull();
    expect(await findSnapshot(directory, 'jamais/vu')).toBeNull();
  });
});

describe('FileBenchmarkRepository', () => {
  const run = (id: string) => ({ id }) as BenchmarkRun;

  it('garde les essais du plus récent au plus ancien, même écrits en même temps', async () => {
    const repository = new FileBenchmarkRepository(join(directory, 'sous-dossier', 'essais.json'));
    expect(await repository.list()).toEqual([]);
    await Promise.all(['1', '2', '3'].map((id) => repository.add(run(id))));
    await repository.remove('2');
    expect(await repository.list()).toEqual([run('3'), run('1')]);
  });
});
