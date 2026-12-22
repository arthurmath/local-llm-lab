import type { ModelDefinition } from './model-definition.ts';

const HUGGING_FACE = 'https://huggingface.co';

/** Le modèle témoin : le même sur les deux moteurs, pour comparer vLLM et Ollama à armes égales. */
export const ministral3: ModelDefinition = {
  card: {
    id: 'ministral-3-14b',
    name: 'Ministral 3 14B',
    publisher: 'Mistral AI',
    released: 'Décembre 2025',
    license: 'Apache 2.0',
    summary:
      'Un modèle dense classique : presque tous ses 13,5 milliards de paramètres sont relus à chaque token. Servi par les deux moteurs, il sert de référence pour les comparer.',
    huggingFaceUrl: `${HUGGING_FACE}/mistralai/Ministral-3-14B-Instruct-2512`,
    architecture: {
      family: 'Dense, attention groupée (GQA)',
      textParams: 13.506e9,
      activeParams: 12.835e9,
      visionParams: 0.439e9,
      layers: 40,
      hiddenSize: 5120,
      attentionHeads: 32,
      vocabSize: 131_072,
      maxContext: 262_144,
      cache: { kind: 'full', layers: 40, kvHeads: 8, headDim: 128 },
    },
    thinkingLevels: ['off'],
    sampling: { temperature: 0.15, topP: 1, topK: 0, minP: 0 },
    strengths: [
      'Très bon en français',
      'Disponible sur les deux moteurs',
      'Architecture simple, idéale pour vérifier les formules',
    ],
    limits: [
      'Pas de réflexion dans cette version Instruct',
      'KV cache lourd : 164 Ko par token',
      'Images acceptées sur Ollama seulement',
    ],
    builds: [
      {
        id: 'ministral-3-14b.ollama.q4_k_m',
        engine: 'ollama',
        ref: 'ministral-3:14b',
        quantization: 'Q4_K_M',
        downloadBytes: 9.1e9,
        textWeightBytes: 8.228e9,
        sourceUrl: 'https://ollama.com/library/ministral-3:14b',
        installCommand: 'ollama pull ministral-3:14b',
        vision: true,
        // Ollama réserve contexte × places dès le lancement : 4 × 4096 tokens pèsent déjà 2,7 Go ici.
        settings: { contextTokens: 4096 },
        note: 'GGUF : les couches sensibles gardent plus de bits, d’où 4,9 bits par paramètre en moyenne.',
      },
      {
        id: 'ministral-3-14b.vllm.4bit',
        engine: 'vllm',
        ref: 'mlx-community/Ministral-3-14B-Instruct-2512-4bit',
        quantization: 'MLX 4 bits',
        downloadBytes: 8.42e9,
        textWeightBytes: 7.597e9,
        sourceUrl: `${HUGGING_FACE}/mlx-community/Ministral-3-14B-Instruct-2512-4bit`,
        installCommand:
          'uvx --from huggingface_hub hf download mlx-community/Ministral-3-14B-Instruct-2512-4bit',
        vision: false,
        note: 'MLX : 4 bits partout, plus une échelle par groupe de 64 poids, soit 4,5 bits par paramètre.',
      },
      {
        id: 'ministral-3-14b.vllm.6bit',
        engine: 'vllm',
        ref: 'mlx-community/Ministral-3-14B-Instruct-2512-6bit',
        quantization: 'MLX 6 bits',
        downloadBytes: 11.81e9,
        textWeightBytes: 10.974e9,
        sourceUrl: `${HUGGING_FACE}/mlx-community/Ministral-3-14B-Instruct-2512-6bit`,
        installCommand:
          'uvx --from huggingface_hub hf download mlx-community/Ministral-3-14B-Instruct-2512-6bit',
        vision: false,
        note: 'Optionnel, pour mesurer l’effet de la quantisation à modèle égal.',
      },
    ],
  },
};
