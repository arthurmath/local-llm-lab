import { describe as group, expect, it } from 'vitest';
import { quantizeAffine } from '../../src/quantization.ts';
import { entropyBits, resample } from '../../src/sampling.ts';
import { describe, mean, percentile } from '../../src/stats.ts';

group('percentile', () => {
  it('suit la méthode de NumPy', () => {
    const values = [15, 20, 35, 40, 50];
    expect(percentile(values, 50)).toBe(35);
    expect(percentile(values, 95)).toBeCloseTo(48);
    expect(percentile([50, 15, 40, 20, 35], 40)).toBeCloseTo(29);
  });

  it('gère les bords', () => {
    expect(percentile([], 95)).toBeNull();
    expect(percentile([7], 95)).toBe(7);
    expect(() => percentile([1], 101)).toThrow(RangeError);
    expect(mean([])).toBeNull();
    expect(describe([])).toBeNull();
  });

  it('ne modifie pas le tableau reçu', () => {
    const values = [3, 1, 2];
    describe(values);
    expect(values).toEqual([3, 1, 2]);
  });
});

group('resample', () => {
  const candidates = [0.5, 0.3, 0.15, 0.05].map((p, i) => ({ token: 'abcd'[i] ?? '', logprob: Math.log(p) }));
  const neutral = { temperature: 1, topK: 0, topP: 1, minP: 0 };
  const probabilities = (settings: Partial<typeof neutral>) =>
    resample(candidates, { ...neutral, ...settings }).map((c) => Number(c.probability.toFixed(4)));

  it('laisse la distribution intacte sans réglage', () => {
    expect(probabilities({})).toEqual([0.5, 0.3, 0.15, 0.05]);
  });

  it('devient glouton à température 0', () => {
    expect(probabilities({ temperature: 0 })).toEqual([1, 0, 0, 0]);
  });

  it('aplatit la distribution quand la température monte', () => {
    const [hot = 0] = probabilities({ temperature: 2 });
    const [cold = 0] = probabilities({ temperature: 0.5 });
    expect(hot).toBeLessThan(0.5);
    expect(cold).toBeGreaterThan(0.5);
  });

  it('renormalise après top-k, top-p et min-p', () => {
    expect(probabilities({ topK: 2 })).toEqual([0.625, 0.375, 0, 0]);
    expect(probabilities({ topP: 0.7 })).toEqual([0.625, 0.375, 0, 0]);
    expect(probabilities({ minP: 0.2 })).toEqual([0.5263, 0.3158, 0.1579, 0]);
  });

  it('dit quel réglage a écarté chaque candidat', () => {
    const excluded = resample(candidates, { ...neutral, topK: 3, topP: 0.7 }).map((c) => c.excludedBy);
    expect(excluded).toEqual([null, null, 'topP', 'topK']);
  });

  it('accepte une liste vide', () => expect(resample([], neutral)).toEqual([]));
});

group('entropyBits', () => {
  it('vaut 0 sans hésitation et 2 bits pour quatre choix égaux', () => {
    expect(entropyBits([1, 0, 0])).toBe(0);
    expect(entropyBits([0.25, 0.25, 0.25, 0.25])).toBe(2);
  });
});

group('quantizeAffine', () => {
  const weights = Array.from({ length: 256 }, (_, i) => Math.sin(i * 12.9898) * 0.05);

  it('réduit l’erreur à chaque bit ajouté', () => {
    const errors = [2, 3, 4, 6, 8].map((bits) => quantizeAffine(weights, bits, 64).relativeError);
    expect(errors).toEqual([...errors].sort((a, b) => b - a));
  });

  it('n’utilise pas plus de valeurs que la grille n’en permet', () => {
    const { restored } = quantizeAffine(weights.slice(0, 64), 2, 64);
    expect(new Set(restored.map((v) => v.toFixed(9))).size).toBeLessThanOrEqual(4);
  });

  it('compte l’échelle dans les bits réels, comme les fichiers MLX : 4,5 bits pour du 4 bits', () => {
    expect(quantizeAffine(weights, 4, 64).effectiveBits).toBe(4.5);
  });

  it('garde un groupe constant sans diviser par zéro', () => {
    expect(quantizeAffine([0.2, 0.2], 4, 64)).toMatchObject({ restored: [0.2, 0.2], relativeError: 0 });
  });

  it('refuse des paramètres absurdes', () => {
    expect(() => quantizeAffine(weights, 0, 64)).toThrow(RangeError);
    expect(() => quantizeAffine(weights, 4, 0)).toThrow(RangeError);
  });
});
