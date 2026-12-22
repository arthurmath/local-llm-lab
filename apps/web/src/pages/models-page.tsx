import { bytesPerParam, decodeCeiling, kvBytesPerToken, type ModelBuild, type ModelCard } from '@lab/shared';
import { ArrowUpRight, Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '../components/controls.tsx';
import { EngineMark } from '../components/engine-mark.tsx';
import { formatBytes, formatGb, formatNumber, formatParams, formatRate } from '../lib/format.ts';
import { useLab } from '../lib/lab-context.tsx';
import { hrefOf } from '../lib/route.ts';

export function ModelsPage() {
  const { catalog } = useLab();
  return (
    <div className="page">
      <PageHeader title="Modèles">
        Trois modèles récents, trois architectures. Leurs chiffres expliquent la vitesse et la mémoire que tu
        mesures ailleurs.
      </PageHeader>
      <div className="cards">
        {catalog.models.map((model) => (
          <Card key={model.id} model={model} />
        ))}
      </div>
    </div>
  );
}

function specsOf(model: ModelCard): { label: string; value: string; hint?: string }[] {
  const { architecture: a } = model;
  return [
    { label: 'Architecture', value: a.family },
    { label: 'Paramètres', value: formatParams(a.textParams), hint: 'Décide de la mémoire' },
    { label: 'Lus à chaque token', value: formatParams(a.activeParams), hint: 'Décide de la vitesse' },
    { label: 'Experts', value: a.experts ? `${a.experts.active} actifs sur ${a.experts.total}` : 'aucun' },
    { label: 'Couches', value: String(a.layers) },
    { label: 'Dimension cachée', value: formatNumber(a.hiddenSize) },
    { label: 'Têtes d’attention', value: String(a.attentionHeads) },
    {
      label: 'KV cache par token',
      value: formatBytes(kvBytesPerToken(a)),
      hint: 'Décide du nombre de conversations',
    },
    { label: 'Contexte maximal', value: `${formatNumber(a.maxContext)} tokens` },
    { label: 'Vocabulaire', value: `${formatNumber(a.vocabSize)} tokens` },
    {
      label: 'Images',
      value: a.visionParams > 0 ? `oui, ${formatParams(a.visionParams)} de paramètres en plus` : 'non',
    },
    { label: 'Réflexion', value: model.thinkingLevels.length > 1 ? 'réglable' : 'non' },
    { label: 'Licence', value: model.license },
  ];
}

function Card({ model }: { model: ModelCard }) {
  return (
    <article className="card">
      <header>
        <p className="hint">
          {model.publisher}, {model.released.toLowerCase()}
        </p>
        <h2>{model.name}</h2>
        <p>{model.summary}</p>
        <a className="link-button" href={model.huggingFaceUrl} target="_blank" rel="noreferrer">
          Fiche Hugging Face <ArrowUpRight aria-hidden="true" />
        </a>
      </header>
      <dl className="specs">
        {specsOf(model).map((spec) => (
          <div key={spec.label}>
            <dt>
              {spec.label}
              {spec.hint ? <small>{spec.hint}</small> : null}
            </dt>
            <dd>{spec.value}</dd>
          </div>
        ))}
      </dl>
      <div className="card-notes">
        <div>
          <h3>Points forts</h3>
          <ul>
            {model.strengths.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
        <div>
          <h3>Limites</h3>
          <ul>
            {model.limits.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </div>
      <h3>Formats</h3>
      <ul className="builds">
        {model.builds.map((build) => (
          <Build key={build.id} model={model} build={build} />
        ))}
      </ul>
    </article>
  );
}

function Build({ model, build }: { model: ModelCard; build: ModelBuild }) {
  const { catalog, isInstalled, update } = useLab();
  const [copied, setCopied] = useState(false);
  const installed = isInstalled(build);
  const ceiling = decodeCeiling({
    bandwidthBytesPerSecond: catalog.hardware.bandwidthBytesPerSecond,
    architecture: model.architecture,
    build,
  });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(build.installCommand);
      setCopied(true);
    } catch {
      // Presse-papiers refusé : la commande reste sélectionnable à la main.
      setCopied(false);
    }
  };
  return (
    <li>
      <div className="build-head">
        <EngineMark engine={build.engine} />
        <strong>{build.quantization}</strong>
        <a
          href={build.sourceUrl}
          target="_blank"
          rel="noreferrer"
          aria-label={`Source du format ${build.quantization}`}
        >
          Source <ArrowUpRight aria-hidden="true" />
        </a>
      </div>
      <p className="num build-facts">
        {formatGb(build.downloadBytes)}, {formatNumber(bytesPerParam(model.architecture, build) * 8, 1)} bits
        par paramètre, plafond {formatRate(ceiling)} tok/s
      </p>
      {build.note ? <p className="hint">{build.note}</p> : null}
      {installed ? (
        <a className="link-button" href={hrefOf('discuter')} onClick={() => update({ buildId: build.id })}>
          <Check aria-hidden="true" /> Installé, discuter avec
        </a>
      ) : (
        <div className="install">
          <code>{build.installCommand}</code>
          <button
            type="button"
            className="icon-button"
            aria-label="Copier la commande"
            onClick={() => void copy()}
          >
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          </button>
        </div>
      )}
    </li>
  );
}
