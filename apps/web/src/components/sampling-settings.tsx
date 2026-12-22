import type { ModelCard, Sampling, ThinkingLevel } from '@lab/shared';
import { formatNumber } from '../lib/format.ts';
import { Segmented, Slider } from './controls.tsx';

export const THINKING_LABELS: Record<ThinkingLevel, string> = {
  off: 'Aucune',
  low: 'Courte',
  medium: 'Moyenne',
  high: 'Libre',
};

const THINKING_HINTS: Record<ThinkingLevel, string> = {
  off: 'Le modèle répond tout de suite.',
  low: 'Brouillon coupé à 128 tokens, puis conclusion forcée.',
  medium: 'Brouillon coupé à 768 tokens, puis conclusion forcée.',
  high: 'Le modèle s’arrête quand il veut. Prévois une limite de tokens élevée.',
};

interface SamplingSettingsProps {
  model: ModelCard;
  sampling: Sampling;
  thinking: ThinkingLevel;
  onSampling: (change: Partial<Sampling>) => void;
  onThinking: (level: ThinkingLevel) => void;
}

export function SamplingSettings({
  model,
  sampling,
  thinking,
  onSampling,
  onThinking,
}: SamplingSettingsProps) {
  return (
    <>
      {model.thinkingLevels.length > 1 ? (
        <Segmented<ThinkingLevel>
          label="Réflexion"
          value={thinking}
          options={model.thinkingLevels.map((level) => ({ value: level, label: THINKING_LABELS[level] }))}
          onChange={onThinking}
          hint={THINKING_HINTS[thinking]}
        />
      ) : (
        <p className="hint">{model.name} répond toujours sans réfléchir. Qwen et GLM savent le faire.</p>
      )}
      <SamplerSliders sampling={sampling} onChange={onSampling} />
      <Slider
        label="Pénalité de répétition"
        value={sampling.repeatPenalty}
        min={1}
        max={1.5}
        step={0.05}
        format={(value) => (value === 1 ? 'aucune' : formatNumber(value, 2))}
        onChange={(repeatPenalty) => onSampling({ repeatPenalty })}
        hint="Rend moins probables les tokens déjà écrits."
      />
      <Slider
        label="Longueur maximale"
        value={sampling.maxTokens}
        min={32}
        max={4096}
        step={32}
        format={(value) => `${formatNumber(value)} tokens`}
        onChange={(maxTokens) => onSampling({ maxTokens })}
        hint="Réflexion comprise."
      />
      <label className="field">
        <span className="field-label">Graine</span>
        <input
          type="number"
          min={0}
          step={1}
          placeholder="Aléatoire"
          value={sampling.seed ?? ''}
          onChange={(event) => {
            const seed = event.target.valueAsNumber;
            onSampling({ seed: Number.isInteger(seed) && seed >= 0 ? seed : null });
          }}
        />
        <span className="hint">Même graine, mêmes réglages : même réponse.</span>
      </label>
    </>
  );
}

type SamplerValues = Pick<Sampling, 'temperature' | 'topP' | 'topK' | 'minP'>;

/** Les quatre réglages qui décident du prochain token, partagés avec la page Concepts. */
export function SamplerSliders({
  sampling,
  onChange,
}: {
  sampling: SamplerValues;
  onChange: (change: Partial<SamplerValues>) => void;
}) {
  return (
    <>
      <Slider
        label="Température"
        value={sampling.temperature}
        min={0}
        max={2}
        step={0.05}
        format={(value) => formatNumber(value, 2)}
        onChange={(temperature) => onChange({ temperature })}
        hint={
          sampling.temperature === 0
            ? 'Toujours le token le plus probable.'
            : sampling.temperature < 1
              ? 'Renforce les favoris, écarte les tokens rares.'
              : sampling.temperature === 1
                ? 'Les probabilités du modèle, telles quelles.'
                : 'Aplatit les probabilités : plus de surprise, plus de risque.'
        }
      />
      <Slider
        label="Top-p"
        value={sampling.topP}
        min={0.05}
        max={1}
        step={0.05}
        format={(value) => (value === 1 ? 'désactivé' : formatNumber(value, 2))}
        onChange={(topP) => onChange({ topP })}
        hint="Garde les favoris jusqu'à cumuler cette probabilité."
      />
      <Slider
        label="Top-k"
        value={sampling.topK}
        min={0}
        max={100}
        step={1}
        format={(value) => (value === 0 ? 'désactivé' : formatNumber(value))}
        onChange={(topK) => onChange({ topK })}
        hint="Garde au plus ce nombre de candidats."
      />
      <Slider
        label="Min-p"
        value={sampling.minP}
        min={0}
        max={0.5}
        step={0.01}
        format={(value) => (value === 0 ? 'désactivé' : formatNumber(value, 2))}
        onChange={(minP) => onChange({ minP })}
        hint="Écarte les candidats trop loin derrière le premier."
      />
    </>
  );
}
