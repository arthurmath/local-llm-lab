import type { ModelDefinition } from './model-definition.ts';

/** Servi par Ollama : la version MLX 4 bits pèse 16,9 Go, trop pour un Mac de 24 Go. */
export const glm47Flash: ModelDefinition = {
  card: {
    id: 'glm-4.7-flash',
    name: 'GLM-4.7-Flash',
    publisher: 'Z.ai',
    released: 'Janvier 2026',
    license: 'MIT',
    summary:
      'Un mélange d’experts (MoE) : 30 milliards de paramètres en mémoire, mais seulement 3,6 milliards lus à chaque token. Il occupe plus de place que Ministral et génère pourtant presque trois fois plus vite.',
    huggingFaceUrl: 'https://huggingface.co/zai-org/GLM-4.7-Flash',
    architecture: {
      family: 'MoE, attention latente (MLA)',
      textParams: 29.94e9,
      // Attention, expert partagé et tête : 1,83 Md. Experts choisis : 4 sur 64, soit 1,74 Md.
      activeParams: 3.57e9,
      visionParams: 0,
      layers: 47,
      hiddenSize: 2048,
      attentionHeads: 20,
      vocabSize: 154_880,
      maxContext: 202_752,
      cache: { kind: 'latent', layers: 47, latentDim: 512 + 64 },
      experts: { total: 64, active: 4 },
    },
    thinkingLevels: ['off', 'low', 'medium', 'high'],
    sampling: { temperature: 1, topP: 0.95, topK: 0, minP: 0.01 },
    strengths: ['Très rapide pour sa taille', 'Réflexion réglable', 'Bon en code et en raisonnement'],
    limits: [
      'Quantisé à 3,4 bits pour tenir en mémoire',
      'Texte seulement',
      'Ferme tes autres applications : il occupe 13 Go',
    ],
    builds: [
      {
        id: 'glm-4.7-flash.ollama.ud-iq3_xxs',
        engine: 'ollama',
        ref: 'hf.co/unsloth/GLM-4.7-Flash-GGUF:UD-IQ3_XXS',
        quantization: 'UD-IQ3_XXS',
        downloadBytes: 12.91e9,
        textWeightBytes: 12.91e9,
        sourceUrl: 'https://huggingface.co/unsloth/GLM-4.7-Flash-GGUF',
        installCommand: 'ollama pull hf.co/unsloth/GLM-4.7-Flash-GGUF:UD-IQ3_XXS',
        vision: false,
        // Les poids prennent déjà 13 Go : une seule place, pour ne pas faire swapper la machine.
        settings: { maxParallel: 1 },
        note: 'Quantisation dynamique : les couches critiques gardent plus de bits que les experts.',
      },
    ],
  },
  renderResumedPrompt: ({ systemPrompt, messages, thinking }) => {
    const history = messages
      .map(({ role, content }) =>
        role === 'user' ? `<|user|>${content}` : `<|assistant|></think>${content}`,
      )
      .join('');
    return `[gMASK]<sop><|system|>${systemPrompt}${history}<|assistant|><think>${thinking}</think>`;
  },
};
