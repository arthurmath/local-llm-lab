import { readFileSync } from 'node:fs';
import { DEFAULT_ENGINE_SETTINGS } from '@lab/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readConfig } from '../../src/config.ts';
import { parseOllamaLine, toOllamaBody } from '../../src/infra/ollama.engine.ts';
import { MacSystemProbe, parseCpuClusters, parseSystemStats } from '../../src/infra/system.probe.ts';
import { parseVllmMetrics, toVllmBody, vllmArgs, VllmStreamParser } from '../../src/infra/vllm.engine.ts';
import type { EngineChunk } from '../../src/services/engine.port.ts';
import {
  catalog,
  generationRequest,
  OLLAMA_GLM,
  OLLAMA_MINISTRAL,
  VLLM_MINISTRAL,
  VLLM_QWEN,
} from '../helpers.ts';

/** Flux enregistrés avec les vrais moteurs sur Ministral 3 14B. */
const fixture = (name: string) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '');
const textOf = (chunks: EngineChunk[]) => chunks.map((c) => (c.type === 'token' ? c.text : '')).join('');
const IMAGE = 'data:image/png;base64,AAAA';

describe('flux vLLM', () => {
  it('lit un vrai flux : texte, probabilités et bilan', () => {
    const parser = new VllmStreamParser();
    const chunks = fixture('vllm-ministral.sse.txt').flatMap((line) => [...parser.parse(line)]);
    expect(textOf(chunks)).toMatch(/^Bonjour,/);
    expect(chunks[0]).toMatchObject({ type: 'token', kind: 'answer', text: 'Bon' });
    expect(chunks[0]).toHaveProperty('alternatives.length', 3);
    expect(chunks.at(-1)).toEqual({
      type: 'usage',
      promptTokens: 18,
      cachedPromptTokens: 0,
      outputTokens: 8,
      finishReason: 'stop',
    });
  });

  const line = (delta: object) => `data: ${JSON.stringify({ choices: [{ delta }] })}`;

  it('sépare la réflexion de la réponse', () => {
    const parser = new VllmStreamParser();
    const chunks = [line({ reasoning: 'hum' }), line({ content: 'oui' })].flatMap((l) => [
      ...parser.parse(l),
    ]);
    expect(chunks).toMatchObject([
      { kind: 'thinking', text: 'hum' },
      { kind: 'answer', text: 'oui' },
    ]);
  });

  it('retire les sauts de ligne qui suivent la balise de réflexion lors d’une reprise', () => {
    const parser = new VllmStreamParser(true);
    const chunks = ['\n\n', '\n1', ' \n2'].flatMap((content) => [...parser.parse(line({ content }))]);
    expect(textOf(chunks)).toBe('1 \n2');
  });

  it('remonte une erreur envoyée au milieu du flux', () => {
    const parser = new VllmStreamParser();
    expect(() => [...parser.parse('data: {"error":{"message":"contexte dépassé"}}')]).toThrow(
      'contexte dépassé',
    );
  });
});

describe('flux Ollama', () => {
  it('lit un vrai flux : texte, probabilités, bilan et durée de lecture', () => {
    const chunks = fixture('ollama-ministral.ndjson').flatMap((l) => [...parseOllamaLine(l)]);
    expect(textOf(chunks)).toMatch(/^Bonjour/);
    expect(chunks[0]).toHaveProperty('alternatives.length', 3);
    expect(chunks.at(-1)).toMatchObject({
      type: 'usage',
      promptTokens: 562,
      outputTokens: 8,
      finishReason: 'stop',
    });
    expect(chunks.at(-1)).toHaveProperty('prefillMs', 1939.752);
  });

  it('lit aussi la forme de /api/generate, utilisée pour les reprises', () => {
    expect([...parseOllamaLine('{"response":"un","done":false}')]).toEqual([
      { type: 'token', kind: 'answer', text: 'un' },
    ]);
  });

  it('remonte une erreur envoyée au milieu du flux', () => {
    expect(() => [...parseOllamaLine('{"error":"mémoire insuffisante"}')]).toThrow('mémoire insuffisante');
  });
});

describe('requêtes envoyées', () => {
  it('place les images avant le texte pour vLLM', () => {
    const messages = [{ role: 'user' as const, content: 'Que vois-tu ?', images: [IMAGE] }];
    const body = toVllmBody(generationRequest(VLLM_QWEN, { messages }));
    expect(body.messages).toEqual([
      { role: 'system', content: 'Sois bref.' },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: IMAGE } },
          { type: 'text', text: 'Que vois-tu ?' },
        ],
      },
    ]);
  });

  it('retire l’en-tête data: des images pour Ollama', () => {
    const messages = [{ role: 'user' as const, content: 'Que vois-tu ?', images: [IMAGE] }];
    const body = toOllamaBody(generationRequest(OLLAMA_MINISTRAL, { messages }));
    expect(body.messages).toContainEqual({ role: 'user', content: 'Que vois-tu ?', images: ['AAAA'] });
  });

  it('garde un message système vide, sinon Ministral injecte celui de Mistral', () => {
    const empty = { role: 'system', content: '' };
    expect(toVllmBody(generationRequest(VLLM_MINISTRAL, { systemPrompt: '' })).messages).toContainEqual(
      empty,
    );
    expect(toOllamaBody(generationRequest(OLLAMA_MINISTRAL, { systemPrompt: '' })).messages).toContainEqual(
      empty,
    );
  });

  it('active la réflexion dans le gabarit de chaque moteur', () => {
    expect(toVllmBody(generationRequest(VLLM_QWEN, { thinking: true }))).toMatchObject({
      chat_template_kwargs: { enable_thinking: true },
    });
    expect(toOllamaBody(generationRequest(OLLAMA_GLM, { thinking: true }))).toMatchObject({ think: true });
  });

  it('referme la réflexion et continue le message sur vLLM', () => {
    const body = toVllmBody(
      generationRequest(VLLM_QWEN, { thinking: true, resumeAfterThinking: 'brouillon' }),
    );
    expect(body).toMatchObject({ continue_final_message: true, add_generation_prompt: false });
    expect(body.messages).toContainEqual({ role: 'assistant', content: '<think>\nbrouillon\n</think>\n\n' });
    expect(body).not.toHaveProperty('chat_template_kwargs');
  });

  it('referme la réflexion par un prompt brut sur Ollama', () => {
    const body = toOllamaBody(
      generationRequest(OLLAMA_GLM, { thinking: true, resumeAfterThinking: 'brouillon' }),
    );
    expect(body).toMatchObject({ raw: true });
    expect(body.prompt).toBe(
      '[gMASK]<sop><|system|>Sois bref.<|user|>Salut<|assistant|><think>brouillon</think>',
    );
    expect(body).not.toHaveProperty('messages');
  });

  it('demande les probabilités et la graine seulement si on les veut', () => {
    const plain = toVllmBody(generationRequest(VLLM_MINISTRAL));
    expect(plain).not.toHaveProperty('logprobs');
    expect(plain).not.toHaveProperty('seed');
    const request = generationRequest(VLLM_MINISTRAL, { topLogprobs: 5 });
    const full = toVllmBody({ ...request, sampling: { ...request.sampling, seed: 0 } });
    expect(full).toMatchObject({ logprobs: true, top_logprobs: 5, seed: 0 });
  });
});

describe('vllmArgs', () => {
  const args = (id: string, change = {}) =>
    vllmArgs('/modele', catalog.servable(id), { ...DEFAULT_ENGINE_SETTINGS, ...change }, 8011).join(' ');

  it('traduit les réglages en options', () => {
    const line = args(VLLM_MINISTRAL, {
      contextTokens: 4096,
      maxParallel: 32,
      kvCacheGb: 1.5,
      prefixCaching: false,
    });
    expect(line).toContain('--host 127.0.0.1 --port 8011');
    expect(line).toContain('--max-model-len 4096 --max-num-seqs 32 --kv-cache-memory-bytes 1500000000');
    expect(line).toContain('--no-enable-prefix-caching');
    expect(line).not.toContain('--reasoning-parser');
  });

  it('ajoute la réflexion et les images pour les modèles qui les gèrent', () => {
    expect(args(VLLM_QWEN)).toContain('--reasoning-parser qwen3');
    expect(args(VLLM_QWEN)).toContain('--limit-mm-per-prompt {"image":4,"video":0}');
  });
});

describe('mesures lues chez les autres', () => {
  it('lit les métriques Prometheus de vLLM et la taille du KV cache dans ses logs', () => {
    const text = [
      'vllm:num_requests_running{engine="0",model_name="m"} 3.0',
      'vllm:num_requests_waiting{engine="0",model_name="m"} 1.0',
      'vllm:kv_cache_usage_perc{engine="0",model_name="m"} 0.125',
      'vllm:prefix_cache_queries_total{engine="0",model_name="m"} 200.0',
      'vllm:prefix_cache_hits_total{engine="0",model_name="m"} 1.5e+02',
    ].join('\n');
    expect(parseVllmMetrics(text, ['INFO GPU KV cache size: 9,152 tokens'])).toEqual({
      running: 3,
      waiting: 1,
      kvCacheUsage: 0.125,
      kvCacheTokens: 9152,
      prefixCacheHitRate: 0.75,
    });
  });

  it('rend null pour ce que vLLM ne publie pas encore', () => {
    expect(parseVllmMetrics('', [])).toMatchObject({
      running: 0,
      kvCacheUsage: null,
      prefixCacheHitRate: null,
    });
  });

  it('lit l’état du GPU et de la mémoire de macOS', () => {
    const ioreg = '"PerformanceStatistics" = {"In use system memory"=9743106048,"Device Utilization %"=96}';
    const sysctl =
      'kern.memorystatus_level: 26\nvm.swapusage: total = 3072.00M  used = 2048.00M  free = 1024.00M';
    expect(parseSystemStats(ioreg, sysctl)).toEqual({
      gpuUtilization: 0.96,
      gpuMemoryBytes: 9_743_106_048,
      freeMemoryRatio: 0.26,
      swapUsedBytes: 2 ** 31,
    });
    expect(parseSystemStats('', '')).toEqual({
      gpuUtilization: null,
      gpuMemoryBytes: null,
      freeMemoryRatio: null,
      swapUsedBytes: null,
    });
  });
});

describe('parseCpuClusters', () => {
  it('lit les groupes de cœurs, ou null si macOS ne répond pas', () => {
    const sysctl =
      'hw.perflevel0.name: Super\nhw.perflevel0.physicalcpu: 4\nhw.perflevel1.name: Efficiency\nhw.perflevel1.physicalcpu: 6';
    expect(parseCpuClusters(sysctl)).toEqual([
      { name: 'Super', cores: 4 },
      { name: 'Efficiency', cores: 6 },
    ]);
    expect(parseCpuClusters('')).toBeNull();
  });
});

describe('MacSystemProbe', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** Sert les valeurs du compteur GPU dans l'ordre des lectures. */
  const probeReading = (...percents: number[]) => {
    let reads = 0;
    const probe = new MacSystemProbe(undefined, (command) =>
      Promise.resolve(command === 'ioreg' ? `"Device Utilization %"=${percents[reads++]}` : ''),
    );
    return { probe, reads: () => reads };
  };
  const utilizationOf = async (stats: ReturnType<MacSystemProbe['stats']>) => {
    await vi.advanceTimersByTimeAsync(100);
    return (await stats).gpuUtilization;
  };

  it('partage une seule lecture entre les clients simultanés, puis la renouvelle', async () => {
    const { probe, reads } = probeReading(98, 50);
    const clients = [probe.stats(), probe.stats(), probe.stats()];
    expect(await Promise.all(clients.map(utilizationOf))).toEqual([0.98, 0.98, 0.98]);
    expect(reads()).toBe(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(await utilizationOf(probe.stats())).toBe(0.5);
  });

  it('écarte un 0 % dû à la lecture d’un autre outil', async () => {
    expect(await utilizationOf(probeReading(0, 97).probe.stats())).toBe(0.97);
  });

  it('garde un 0 % confirmé', async () => {
    expect(await utilizationOf(probeReading(0, 0).probe.stats())).toBe(0);
  });
});

describe('readConfig', () => {
  it('a des valeurs par défaut et refuse un port invalide', () => {
    expect(readConfig({})).toMatchObject({ LAB_PORT: 4300, LAB_SIMULATED: '0' });
    expect(() => readConfig({ LAB_PORT: '80' })).toThrow('LAB_PORT');
  });
});
