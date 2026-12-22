import type { Architecture, KvCacheType, ModelBuild } from './catalog.ts';
import type { EngineSettings } from './contracts.ts';

export const GB = 1e9;

/**
 * Octets par élément du KV cache. q8_0 et q4_0 sont des formats par blocs de 32 valeurs
 * avec un facteur d'échelle de 2 octets, d'où 34/32 et 18/32 plutôt que 1 et 0,5.
 */
export const KV_BYTES_PER_ELEMENT: Record<KvCacheType, number> = {
  f16: 2,
  q8_0: 34 / 32,
  q4_0: 18 / 32,
};

/** Nombre de valeurs ajoutées au KV cache pour chaque token de contexte. */
export function kvElementsPerToken(architecture: Architecture): number {
  const { cache } = architecture;
  switch (cache.kind) {
    case 'full':
    case 'hybrid':
      return 2 * cache.layers * cache.kvHeads * cache.headDim;
    case 'latent':
      return cache.layers * cache.latentDim;
  }
}

export function kvBytesPerToken(architecture: Architecture, type: KvCacheType = 'f16'): number {
  return kvElementsPerToken(architecture) * KV_BYTES_PER_ELEMENT[type];
}

/** Mémoire fixe par conversation (état récurrent des modèles hybrides), indépendante de la longueur. */
export function fixedBytesPerConversation(architecture: Architecture): number {
  return architecture.cache.kind === 'hybrid' ? architecture.cache.recurrentBytesPerSequence : 0;
}

/** Octets réellement occupés par paramètre, échelles de quantisation comprises. */
export function bytesPerParam(architecture: Architecture, build: ModelBuild): number {
  return build.textWeightBytes / architecture.textParams;
}

export interface CapacityInput {
  memoryBytes: number;
  /** Part de la mémoire que l'on s'autorise à remplir (0,9 par défaut). */
  usableRatio: number;
  params: number;
  bytesPerParam: number;
  kvBytesPerToken: number;
  avgTokensPerConversation: number;
  fixedBytesPerConversation?: number;
  /** Tampons de calcul du moteur, typiquement 0,5 à 1 Go. */
  workingBytes: number;
}

export interface CapacityResult {
  usableBytes: number;
  weightBytes: number;
  workingBytes: number;
  kvBudgetBytes: number;
  bytesPerConversation: number;
  /** Conversations simultanées qui tiennent en mémoire. Zéro si les poids ne tiennent déjà pas. */
  conversations: number;
  kvTokens: number;
  fits: boolean;
}

/**
 * Mémoire × 0,9 = paramètres × octets/paramètre + KV/token × tokens/conv × conversations + mémoire de travail,
 * résolue pour le nombre de conversations.
 */
export function solveCapacity(input: CapacityInput): CapacityResult {
  const usableBytes = input.memoryBytes * input.usableRatio;
  const weightBytes = input.params * input.bytesPerParam;
  const kvBudgetBytes = Math.max(0, usableBytes - weightBytes - input.workingBytes);
  const bytesPerConversation =
    input.kvBytesPerToken * input.avgTokensPerConversation + (input.fixedBytesPerConversation ?? 0);
  return {
    usableBytes,
    weightBytes,
    workingBytes: input.workingBytes,
    kvBudgetBytes,
    bytesPerConversation,
    conversations: bytesPerConversation > 0 ? Math.floor(kvBudgetBytes / bytesPerConversation) : 0,
    kvTokens: input.kvBytesPerToken > 0 ? Math.floor(kvBudgetBytes / input.kvBytesPerToken) : 0,
    fits: usableBytes >= weightBytes + input.workingBytes,
  };
}

/** Tampons de calcul du moteur, borne haute observée. */
export const WORKING_BYTES = 1e9;

/** Ollama impose ce minimum aux modèles qui lisent des images, même si on lui demande moins. */
const OLLAMA_VISION_MIN_CONTEXT = 2048;

/** Tokens de contexte réellement réservés pour chaque conversation. */
export function effectiveContextTokens(build: ModelBuild, settings: EngineSettings): number {
  return build.engine === 'ollama' && build.vision
    ? Math.max(settings.contextTokens, OLLAMA_VISION_MIN_CONTEXT)
    : settings.contextTokens;
}

/**
 * Mémoire GPU réservée au lancement, avant la moindre requête. vLLM réserve une enveloppe de KV cache partagée,
 * Ollama découpe d'avance un contexte complet par place.
 */
export function launchMemoryBytes(
  architecture: Architecture,
  build: ModelBuild,
  settings: EngineSettings,
): number {
  const kvBytes =
    build.engine === 'vllm'
      ? settings.kvCacheGb * GB
      : settings.maxParallel *
        (effectiveContextTokens(build, settings) * kvBytesPerToken(architecture, settings.kvCacheType) +
          fixedBytesPerConversation(architecture));
  return build.downloadBytes + kvBytes + WORKING_BYTES;
}

export interface DecodeCeilingInput {
  bandwidthBytesPerSecond: number;
  architecture: Architecture;
  build: ModelBuild;
  contextTokens?: number;
  concurrency?: number;
  kvType?: KvCacheType;
}

/**
 * Plafond théorique de génération (tokens/s cumulés).
 *
 * En décodage, le GPU attend la mémoire et non le calcul : chaque étape relit tous les poids actifs une fois,
 * plus le KV cache de chaque conversation. Les poids étant partagés par le lot, N conversations
 * produisent N tokens par étape pour un coût à peine supérieur : c'est tout l'intérêt du batching.
 */
export function decodeCeiling(input: DecodeCeilingInput): number {
  const { architecture, build, contextTokens = 0, concurrency = 1, kvType = 'f16' } = input;
  const activeWeightBytes = architecture.activeParams * bytesPerParam(architecture, build);
  const kvBytes = kvBytesPerToken(architecture, kvType) * contextTokens;
  return (concurrency * input.bandwidthBytesPerSecond) / (activeWeightBytes + concurrency * kvBytes);
}
