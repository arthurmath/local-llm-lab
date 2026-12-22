export interface QuantizationResult {
  restored: number[];
  /** Erreur quadratique moyenne rapportée à l'écart-type des poids. */
  relativeError: number;
  /** Bits réellement stockés par poids, échelle et décalage de chaque groupe compris. */
  effectiveBits: number;
  levels: number;
}

/** Échelle et décalage stockés en 16 bits par groupe, comme dans les checkpoints MLX. */
const GROUP_OVERHEAD_BITS = 32;

/** Quantisation affine par groupe, celle des modèles MLX servis par vLLM. */
export function quantizeAffine(
  weights: readonly number[],
  bits: number,
  groupSize: number,
): QuantizationResult {
  if (bits < 1 || bits > 16) throw new RangeError(`Nombre de bits invalide : ${bits}`);
  if (groupSize < 1) throw new RangeError(`Taille de groupe invalide : ${groupSize}`);
  const levels = 2 ** bits;
  const restored: number[] = [];
  for (let start = 0; start < weights.length; start += groupSize) {
    const group = weights.slice(start, start + groupSize);
    const min = Math.min(...group);
    const scale = (Math.max(...group) - min) / (levels - 1);
    for (const weight of group) {
      restored.push(scale === 0 ? min : min + Math.round((weight - min) / scale) * scale);
    }
  }
  const average = weights.reduce((sum, w) => sum + w, 0) / Math.max(1, weights.length);
  const variance = weights.reduce((sum, w) => sum + (w - average) ** 2, 0);
  const squaredError = weights.reduce((sum, w, i) => sum + (w - (restored[i] ?? 0)) ** 2, 0);
  return {
    restored,
    relativeError: variance === 0 ? 0 : Math.sqrt(squaredError / variance),
    effectiveBits: bits + GROUP_OVERHEAD_BITS / groupSize,
    levels,
  };
}
