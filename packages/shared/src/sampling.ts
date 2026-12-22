export interface Candidate {
  token: string;
  logprob: number;
}

export interface SamplerSettings {
  temperature: number;
  topK: number;
  topP: number;
  minP: number;
}

export interface SampledCandidate {
  token: string;
  /** Probabilité brute du modèle, à température 1. */
  baseProbability: number;
  /** Probabilité après température et troncature. Zéro si le candidat est écarté. */
  probability: number;
  excludedBy: 'topK' | 'topP' | 'minP' | null;
}

/**
 * Rejoue l'échantillonnage sur les candidats renvoyés par le modèle.
 * Les candidats au-delà du top-k demandé au moteur sont inconnus : le résultat est renormalisé sur ceux que l'on a.
 */
export function resample(candidates: readonly Candidate[], settings: SamplerSettings): SampledCandidate[] {
  const sorted = [...candidates].sort((a, b) => b.logprob - a.logprob);
  if (sorted.length === 0) return [];

  const best = sorted[0]?.logprob ?? 0;
  // À température 0 l'échantillonnage devient glouton : toute la masse va au premier candidat.
  const scaled = sorted.map((c, index) =>
    settings.temperature <= 0 ? (index === 0 ? 1 : 0) : Math.exp((c.logprob - best) / settings.temperature),
  );
  const total = scaled.reduce((sum, v) => sum + v, 0);
  const probabilities = scaled.map((v) => v / total);
  const top = probabilities[0] ?? 0;

  let cumulative = 0;
  const tagged = sorted.map((candidate, index) => {
    const probability = probabilities[index] ?? 0;
    let excludedBy: SampledCandidate['excludedBy'] = null;
    if (settings.topK > 0 && index >= settings.topK) excludedBy = 'topK';
    // top-p garde le plus petit ensemble dont la somme atteint p : on teste la somme avant ce candidat.
    else if (index > 0 && cumulative >= settings.topP) excludedBy = 'topP';
    else if (probability < settings.minP * top) excludedBy = 'minP';
    cumulative += probability;
    return { candidate, probability, excludedBy };
  });

  const kept = tagged.reduce((sum, t) => sum + (t.excludedBy ? 0 : t.probability), 0);
  return tagged.map(({ candidate, probability, excludedBy }) => ({
    token: candidate.token,
    baseProbability: Math.exp(candidate.logprob),
    probability: excludedBy ? 0 : probability / kept,
    excludedBy,
  }));
}

/** Entropie en bits : 0 = le modèle n'hésite pas, plus c'est haut plus le choix est ouvert. */
export function entropyBits(probabilities: readonly number[]): number {
  return probabilities.reduce((sum, p) => (p > 0 ? sum - p * Math.log2(p) : sum), 0);
}
