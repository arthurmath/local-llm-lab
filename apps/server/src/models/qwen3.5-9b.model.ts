import type { ModelDefinition } from './model-definition.ts';

const HUGGING_FACE = 'https://huggingface.co';

/** Servi par vLLM : sa version MLX est la plus légère des deux et accepte les images. */
export const qwen35: ModelDefinition = {
  card: {
    id: 'qwen3.5-9b',
    name: 'Qwen 3.5 9B',
    publisher: 'Alibaba',
    released: 'Février 2026',
    license: 'Apache 2.0',
    summary:
      'Un modèle hybride qui voit les images et sait réfléchir. Trois couches sur quatre remplacent l’attention par un état de taille fixe : son KV cache est cinq fois plus léger que celui de Ministral.',
    huggingFaceUrl: `${HUGGING_FACE}/Qwen/Qwen3.5-9B`,
    architecture: {
      family: 'Hybride : attention + Gated DeltaNet',
      textParams: 8.954e9,
      activeParams: 7.937e9,
      visionParams: 0.456e9,
      layers: 32,
      hiddenSize: 4096,
      attentionHeads: 16,
      vocabSize: 248_320,
      maxContext: 262_144,
      cache: {
        kind: 'hybrid',
        layers: 8,
        kvHeads: 4,
        headDim: 256,
        // 24 couches récurrentes × 32 têtes × une matrice 128 × 128 en float32.
        recurrentBytesPerSequence: 24 * 32 * 128 * 128 * 4,
      },
    },
    thinkingLevels: ['off', 'low', 'medium', 'high'],
    sampling: { temperature: 0.7, topP: 0.8, topK: 20, minP: 0 },
    strengths: ['Images et texte', 'Réflexion réglable', 'KV cache léger, donc longs contextes'],
    limits: [
      'Réfléchit souvent longtemps sans budget',
      'État fixe d’environ 50 Mo par conversation, même courte',
    ],
    builds: [
      {
        id: 'qwen3.5-9b.vllm.4bit',
        engine: 'vllm',
        ref: 'mlx-community/Qwen3.5-9B-MLX-4bit',
        quantization: 'MLX 4 bits',
        downloadBytes: 5.95e9,
        textWeightBytes: 5.038e9,
        sourceUrl: `${HUGGING_FACE}/mlx-community/Qwen3.5-9B-MLX-4bit`,
        installCommand: 'uvx --from huggingface_hub hf download mlx-community/Qwen3.5-9B-MLX-4bit',
        vision: true,
      },
      {
        id: 'qwen3.5-9b.vllm.8bit',
        engine: 'vllm',
        ref: 'mlx-community/Qwen3.5-9B-MLX-8bit',
        quantization: 'MLX 8 bits',
        downloadBytes: 10.43e9,
        textWeightBytes: 9.514e9,
        sourceUrl: `${HUGGING_FACE}/mlx-community/Qwen3.5-9B-MLX-8bit`,
        installCommand: 'uvx --from huggingface_hub hf download mlx-community/Qwen3.5-9B-MLX-8bit',
        vision: true,
        note: 'Optionnel, pour mesurer l’effet de la quantisation à modèle égal.',
      },
    ],
  },
};
