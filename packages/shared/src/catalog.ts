import type { EngineSettings } from './contracts.ts';

export type EngineName = 'vllm' | 'ollama';

export const ENGINE_LABELS: Record<EngineName, string> = { vllm: 'vLLM', ollama: 'Ollama' };
export type KvCacheType = 'f16' | 'q8_0' | 'q4_0';
export type ThinkingLevel = 'off' | 'low' | 'medium' | 'high';

export type AttentionCache =
  /** Attention classique : clés et valeurs de chaque couche sont conservées. */
  | { kind: 'full'; layers: number; kvHeads: number; headDim: number }
  /** Seules certaines couches ont un KV cache, les autres gardent un état récurrent de taille fixe. */
  | { kind: 'hybrid'; layers: number; kvHeads: number; headDim: number; recurrentBytesPerSequence: number }
  /** Attention latente (MLA) : une version compressée des clés et valeurs. */
  | { kind: 'latent'; layers: number; latentDim: number };

export interface Architecture {
  family: string;
  /** Paramètres du modèle de texte, tour de vision exclue. */
  textParams: number;
  /** Paramètres relus à chaque token : sans la table d'embedding, et sans les experts inactifs d'un MoE. */
  activeParams: number;
  visionParams: number;
  layers: number;
  hiddenSize: number;
  attentionHeads: number;
  vocabSize: number;
  maxContext: number;
  cache: AttentionCache;
  experts?: { total: number; active: number };
}

export interface ModelBuild {
  id: string;
  engine: EngineName;
  /** Référence passée au moteur. */
  ref: string;
  quantization: string;
  downloadBytes: number;
  /** Poids du modèle de texte seul, ceux qui sont lus à chaque token. */
  textWeightBytes: number;
  sourceUrl: string;
  installCommand: string;
  /** Les images passent-elles sur ce moteur ? Une même famille peut être vision sur l'un et texte seul sur l'autre. */
  vision: boolean;
  /** Réglages de lancement conseillés pour ce format, là où les valeurs par défaut conviennent mal. */
  settings?: Partial<EngineSettings>;
  note?: string;
}

export interface SamplingDefaults {
  temperature: number;
  topP: number;
  topK: number;
  minP: number;
}

/** Union fermée : ajouter une entreprise sans son logo devient une erreur de compilation. */
export type Publisher = 'Alibaba' | 'Mistral AI' | 'Z.ai';

export interface ModelCard {
  id: string;
  name: string;
  publisher: Publisher;
  released: string;
  license: string;
  summary: string;
  huggingFaceUrl: string;
  architecture: Architecture;
  thinkingLevels: ThinkingLevel[];
  sampling: SamplingDefaults;
  strengths: string[];
  limits: string[];
  builds: ModelBuild[];
}

/** Budget de réflexion en tokens. `null` = sans limite. */
export const THINKING_BUDGETS: Record<Exclude<ThinkingLevel, 'off'>, number | null> = {
  low: 128,
  medium: 768,
  high: null,
};
