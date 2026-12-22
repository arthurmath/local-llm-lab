import { describe, expect, it } from 'vitest';
import { decodeCeiling, kvBytesPerToken, launchMemoryBytes, solveCapacity } from '../../src/capacity.ts';
import type { Architecture, ModelBuild } from '../../src/catalog.ts';
import { DEFAULT_ENGINE_SETTINGS } from '../../src/contracts.ts';

const dense: Architecture = {
  family: 'dense',
  textParams: 13.506e9,
  activeParams: 12.835e9,
  visionParams: 0,
  layers: 40,
  hiddenSize: 5120,
  attentionHeads: 32,
  vocabSize: 131_072,
  maxContext: 262_144,
  cache: { kind: 'full', layers: 40, kvHeads: 8, headDim: 128 },
};
const latent: Architecture = { ...dense, cache: { kind: 'latent', layers: 47, latentDim: 576 } };
const hybrid: Architecture = {
  ...dense,
  cache: { kind: 'hybrid', layers: 8, kvHeads: 4, headDim: 256, recurrentBytesPerSequence: 50e6 },
};
const build = { engine: 'vllm', textWeightBytes: 7.597e9, downloadBytes: 8.42e9 } as ModelBuild;

describe('kvBytesPerToken', () => {
  it('retrouve la capacité annoncée par vLLM pour Ministral 3 (1,5 Go = 9 152 tokens, par blocs de 16)', () => {
    const tokens = Math.floor(1.5e9 / kvBytesPerToken(dense) / 16) * 16;
    expect(tokens).toBe(9152);
  });

  it('retrouve la taille affichée par llama.cpp pour GLM-4.7-Flash (211,5 Mio pour 4 096 tokens)', () => {
    expect((kvBytesPerToken(latent) * 4096) / 2 ** 20).toBeCloseTo(211.5, 1);
  });

  it('retrouve la taille affichée par llama.cpp pour Ministral en q8_0 (1 360 Mio pour 16 384 tokens)', () => {
    expect((kvBytesPerToken(dense, 'q8_0') * 16_384) / 2 ** 20).toBeCloseTo(1360, 1);
  });

  it('ne compte que les couches d’attention d’un modèle hybride', () => {
    expect(kvBytesPerToken(hybrid)).toBe(32_768);
  });
});

describe('solveCapacity', () => {
  const input = {
    memoryBytes: 20e9,
    usableRatio: 0.9,
    params: 10e9,
    bytesPerParam: 0.5,
    kvBytesPerToken: 100_000,
    avgTokensPerConversation: 2000,
    workingBytes: 1e9,
  };

  it('résout la formule : (20 × 0,9 − 5 − 1) / 0,2 = 60 conversations', () => {
    const result = solveCapacity(input);
    expect(result).toMatchObject({ conversations: 60, fits: true, kvTokens: 120_000 });
    expect(result.weightBytes + result.workingBytes + 60 * result.bytesPerConversation).toBeCloseTo(18e9);
  });

  it('ajoute l’état fixe des modèles hybrides à chaque conversation', () => {
    expect(solveCapacity({ ...input, fixedBytesPerConversation: 200e6 }).conversations).toBe(30);
  });

  it('rend zéro quand les poids ne tiennent pas', () => {
    expect(solveCapacity({ ...input, bytesPerParam: 2 })).toMatchObject({ conversations: 0, fits: false });
  });
});

describe('decodeCeiling', () => {
  const base = { bandwidthBytesPerSecond: 153e9, architecture: dense, build };

  it('vaut la bande passante divisée par les octets actifs', () => {
    expect(decodeCeiling(base)).toBeCloseTo(153e9 / (12.835e9 * (7.597 / 13.506)), 6);
  });

  it('croît avec les requêtes simultanées, mais moins que proportionnellement', () => {
    const one = decodeCeiling({ ...base, contextTokens: 2000 });
    const many = decodeCeiling({ ...base, contextTokens: 2000, concurrency: 32 });
    expect(many).toBeGreaterThan(one * 10);
    expect(many).toBeLessThan(one * 32);
  });

  it('monte quand le KV cache est quantisé', () => {
    const at = (kvType: 'f16' | 'q4_0') =>
      decodeCeiling({ ...base, contextTokens: 8000, concurrency: 8, kvType });
    expect(at('q4_0')).toBeGreaterThan(at('f16'));
  });
});

describe('launchMemoryBytes', () => {
  it('réserve une enveloppe partagée avec vLLM, quel que soit le parallélisme', () => {
    const at = (maxParallel: number) =>
      launchMemoryBytes(dense, build, { ...DEFAULT_ENGINE_SETTINGS, kvCacheGb: 2, maxParallel });
    expect(at(1)).toBe(8.42e9 + 2e9 + 1e9);
    expect(at(32)).toBe(at(1));
  });

  it('réserve un contexte complet par place avec Ollama', () => {
    const ollama: ModelBuild = { ...build, engine: 'ollama' };
    const at = (maxParallel: number) =>
      launchMemoryBytes(dense, ollama, { ...DEFAULT_ENGINE_SETTINGS, contextTokens: 4096, maxParallel });
    expect(at(4) - at(1)).toBe(3 * 4096 * 163_840);
  });

  it('compte au moins 2048 tokens par place quand Ollama sert un modèle qui voit', () => {
    const at = (vision: boolean) =>
      launchMemoryBytes(
        dense,
        { ...build, engine: 'ollama', vision },
        { ...DEFAULT_ENGINE_SETTINGS, contextTokens: 512, maxParallel: 32 },
      );
    expect(at(true) - at(false)).toBe(32 * (2048 - 512) * 163_840);
  });
});
