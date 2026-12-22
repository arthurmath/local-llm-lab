import {
  fixedBytesPerConversation,
  kvBytesPerToken,
  launchMemoryBytes,
  type EngineSettings,
  type KvCacheType,
  type ModelBuild,
  type ModelCard,
} from '@lab/shared';
import { formatGb, formatNumber } from '../lib/format.ts';
import { useLab } from '../lib/lab-context.tsx';
import { Segmented, Slider, Switch } from './controls.tsx';

interface LaunchSettingsProps {
  model: ModelCard;
  build: ModelBuild;
  settings: EngineSettings;
  onChange: (change: Partial<EngineSettings>) => void;
}

const CONTEXT_STEPS = [512, 1024, 2048, 4096, 8192, 16_384, 32_768] as const;

/** Réglages lus au démarrage du moteur. Les changer le relance au prochain message. */
export function LaunchSettings({ model, build, settings, onChange }: LaunchSettingsProps) {
  const { catalog } = useLab();
  const { architecture } = model;
  const required = launchMemoryBytes(architecture, build, settings);
  const budget = catalog.hardware.gpuBudgetBytes;
  const kvTokens = Math.floor((settings.kvCacheGb * 1e9) / kvBytesPerToken(architecture));
  const fixed = fixedBytesPerConversation(architecture);

  return (
    <>
      <Slider
        label="Contexte par conversation"
        value={Math.max(
          0,
          CONTEXT_STEPS.findIndex((step) => step >= settings.contextTokens),
        )}
        min={0}
        max={CONTEXT_STEPS.length - 1}
        step={1}
        format={(index) => `${formatNumber(CONTEXT_STEPS[index] ?? settings.contextTokens)} tokens`}
        onChange={(index) => onChange({ contextTokens: CONTEXT_STEPS[index] ?? settings.contextTokens })}
        hint="Prompt et réponse compris. Au-delà, le modèle refuse ou oublie le début."
      />
      <Slider
        label="Requêtes traitées ensemble"
        value={settings.maxParallel}
        min={1}
        max={32}
        step={1}
        onChange={(maxParallel) => onChange({ maxParallel })}
        hint={
          build.engine === 'vllm'
            ? 'Un plafond : vLLM ne prend de la mémoire que pour les requêtes présentes.'
            : 'Ollama réserve un contexte complet par place, même vide.'
        }
      />
      {build.engine === 'vllm' ? (
        <>
          <Slider
            label="Réserve de KV cache"
            value={settings.kvCacheGb}
            min={0.5}
            max={6}
            step={0.25}
            format={(value) => `${formatNumber(value, 2)} Go`}
            onChange={(kvCacheGb) => onChange({ kvCacheGb })}
            hint={`Environ ${formatNumber(kvTokens)} tokens partagés entre les requêtes${
              fixed > 0 ? `, moins ${formatNumber(fixed / 1e6)} Mo d'état fixe par conversation` : ''
            }.`}
          />
          <Switch
            label="Cache de préfixe"
            checked={settings.prefixCaching}
            onChange={(prefixCaching) => onChange({ prefixCaching })}
            hint="Garde en mémoire les débuts de prompt déjà lus."
          />
        </>
      ) : (
        <Segmented<KvCacheType>
          label="Précision du KV cache"
          value={settings.kvCacheType}
          options={[
            { value: 'f16', label: '16 bits' },
            { value: 'q8_0', label: '8 bits' },
            { value: 'q4_0', label: '4 bits' },
          ]}
          onChange={(kvCacheType) => onChange({ kvCacheType })}
          hint="Moins de bits, plus de conversations, un peu moins de précision."
        />
      )}
      <div className={required > budget ? 'memory-need over' : 'memory-need'}>
        <span className="meter" aria-hidden="true">
          <span style={{ width: `${Math.min(1, required / budget) * 100}%` }} />
        </span>
        <p>
          {formatGb(required)} à réserver sur {formatGb(budget)} accordés au GPU.
          {required > budget ? ' C’est trop : réduis le contexte ou les places.' : ''}
        </p>
      </div>
    </>
  );
}
