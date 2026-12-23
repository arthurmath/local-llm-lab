import { ENGINE_LABELS, type EngineName, type ModelBuild, type ModelCard, type Publisher } from '@lab/shared';
import { useId } from 'react';
import { formatParams } from '../lib/format.ts';
import { useLab } from '../lib/lab-context.tsx';
import { Segmented } from './controls.tsx';
import { EngineMark } from './engine-mark.tsx';
import { PublisherLogo } from './publisher-logo.tsx';

interface ModelPickerProps {
  model: ModelCard;
  build: ModelBuild;
  onChange: (build: ModelBuild) => void;
}

/** Choix en trois temps : le modèle, le moteur, puis la quantisation s'il en existe plusieurs. */
export function ModelPicker({ model, build, onChange }: ModelPickerProps) {
  const { catalog, isInstalled } = useLab();
  const name = useId();
  const firstInstalled = (candidate: ModelCard, engine?: EngineName) =>
    candidate.builds.find((b) => isInstalled(b) && (engine === undefined || b.engine === engine));
  const siblings = model.builds.filter((b) => b.engine === build.engine);

  return (
    <>
      <fieldset className="field">
        <legend>Modèle</legend>
        <div className="model-options">
          {catalog.models.map((candidate) => {
            const target = firstInstalled(candidate, build.engine) ?? firstInstalled(candidate);
            return (
              <label key={candidate.id}>
                <input
                  type="radio"
                  name={name}
                  checked={candidate.id === model.id}
                  disabled={!target}
                  onChange={() => target && onChange(target)}
                />
                <span>
                  <PublisherLogo publisher={candidate.publisher} />
                  <strong>{candidate.name}</strong>
                  <small>
                    {target
                      ? `${candidate.publisher}, ${formatParams(candidate.architecture.textParams)} de paramètres`
                      : 'Pas installé, voir la page Modèles'}
                  </small>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <Segmented<EngineName>
        label="Moteur"
        value={build.engine}
        options={(['vllm', 'ollama'] as const).map((engine) => {
          const target = firstInstalled(model, engine);
          return {
            value: engine,
            label: <EngineMark engine={engine} />,
            disabled: !target,
            ...(target ? {} : { title: `${model.name} n'est pas installé pour ${ENGINE_LABELS[engine]}` }),
          };
        })}
        onChange={(engine) => {
          const target = firstInstalled(model, engine);
          if (target) onChange(target);
        }}
        hint={
          new Set(model.builds.map((b) => b.engine)).size === 1
            ? `${model.name} tourne sur ${ENGINE_LABELS[build.engine]}, son format le plus léger. Pour comparer les moteurs, prends Ministral.`
            : undefined
        }
      />
      {siblings.length > 1 ? (
        <Segmented
          label="Quantisation"
          value={build.id}
          options={siblings.map((b) => ({
            value: b.id,
            label: b.quantization,
            disabled: !isInstalled(b),
            ...(isInstalled(b) ? {} : { title: `Pas installé : ${b.installCommand}` }),
          }))}
          onChange={(id) => {
            const target = siblings.find((b) => b.id === id);
            if (target) onChange(target);
          }}
        />
      ) : null}
    </>
  );
}

/** Titres courts des groupes : les options portent déjà le nom complet du modèle. */
const GROUP_LABELS: Record<Publisher, string> = {
  'Mistral AI': 'Mistral',
  Alibaba: 'Qwen',
  'Z.ai': 'GLM',
};

interface BuildSelectProps {
  label: string;
  value: string;
  onChange: (buildId: string) => void;
  disabled?: boolean;
}

/** Version compacte, pour les pages qui comparent plusieurs formats. */
export function BuildSelect({ label, value, onChange, disabled }: BuildSelectProps) {
  const { catalog, isInstalled } = useLab();
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <select value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
        {catalog.models.map((model) => (
          <optgroup key={model.id} label={GROUP_LABELS[model.publisher]}>
            {model.builds.map((build) => (
              <option key={build.id} value={build.id} disabled={!isInstalled(build)}>
                {model.name}, {ENGINE_LABELS[build.engine]} {build.quantization}
                {isInstalled(build) ? '' : ' (pas installé)'}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
