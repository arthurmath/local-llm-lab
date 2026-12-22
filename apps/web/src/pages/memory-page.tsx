import {
  bytesPerParam,
  fixedBytesPerConversation,
  kvBytesPerToken,
  solveCapacity,
  type Architecture,
  type CapacityResult,
  type KvCacheType,
} from '@lab/shared';
import { useState } from 'react';
import { PageHeader, Segmented, Slider } from '../components/controls.tsx';
import { BuildSelect } from '../components/model-picker.tsx';
import { formatBytes, formatGb, formatNumber, formatParams } from '../lib/format.ts';
import { useLab } from '../lib/lab-context.tsx';
import { findBuild } from '../lib/preferences.ts';

type MemorySource = 'machine' | 'gpu';
/** Au-delà, les cases deviennent plus fines que leur séparateur. */
const MAX_CELLS = 48;

export function MemoryPage() {
  const { catalog, build: chatBuild, live } = useLab();
  const { hardware } = catalog;
  const [buildId, setBuildId] = useState(chatBuild.id);
  const [source, setSource] = useState<MemorySource>('gpu');
  const [ratio, setRatio] = useState(0.9);
  const [precision, setPrecision] = useState<number | null>(null);
  const [kvType, setKvType] = useState<KvCacheType>('f16');
  const [tokens, setTokens] = useState(2000);
  const [workingGb, setWorkingGb] = useState(1);

  const choice = findBuild(catalog, buildId);
  if (!choice) return null;
  const { model, build } = choice;
  const { architecture } = model;
  const realPrecision = bytesPerParam(architecture, build);
  const memoryBytes = source === 'machine' ? hardware.memoryBytes : hardware.gpuBudgetBytes;
  const common = {
    memoryBytes,
    usableRatio: ratio,
    avgTokensPerConversation: tokens,
    workingBytes: workingGb * 1e9,
  };
  const result = solveCapacity({
    ...common,
    params: architecture.textParams,
    bytesPerParam: precision ?? realPrecision,
    kvBytesPerToken: kvBytesPerToken(architecture, kvType),
    fixedBytesPerConversation: fixedBytesPerConversation(architecture),
  });
  const engine = live?.engine;
  const loaded = engine?.phase === 'ready' && engine.buildId ? findBuild(catalog, engine.buildId) : null;
  const announced = live?.live?.kvCacheTokens ?? null;

  return (
    <div className="page">
      <PageHeader title="Mémoire">
        Combien de conversations tiennent en même temps ? Tout se joue dans ce qui reste une fois le modèle
        chargé.
      </PageHeader>

      <Equation
        result={result}
        architecture={architecture}
        precision={precision ?? realPrecision}
        kvType={kvType}
        tokens={tokens}
        memoryBytes={memoryBytes}
        ratio={ratio}
      />

      <div className="memory-layout">
        <section className="memory-controls" aria-label="Paramètres du calcul">
          <BuildSelect
            label="Modèle et format"
            value={buildId}
            onChange={(id) => {
              setBuildId(id);
              setPrecision(null);
            }}
          />
          <Segmented<MemorySource>
            label="Mémoire"
            value={source}
            options={[
              { value: 'gpu', label: `Part du GPU, ${formatNumber(hardware.gpuBudgetBytes / 1e9, 1)} Go` },
              { value: 'machine', label: `Machine, ${formatNumber(hardware.memoryBytes / 1e9, 1)} Go` },
            ]}
            onChange={setSource}
            hint={
              source === 'gpu'
                ? 'Sur un Mac, macOS plafonne la mémoire du GPU. C’est la limite réelle.'
                : 'Trop optimiste sur un Mac : macOS et tes applications vivent dans la même mémoire.'
            }
          />
          <Slider
            label="Part utilisable"
            value={ratio}
            min={0.5}
            max={1}
            step={0.05}
            format={(value) => formatNumber(value, 2)}
            onChange={setRatio}
          />
          <Slider
            label="Octets par paramètre"
            value={precision ?? realPrecision}
            min={0.25}
            max={2}
            step={0.01}
            format={(value) => `${formatNumber(value, 2)}, soit ${formatNumber(value * 8, 1)} bits`}
            onChange={setPrecision}
            hint={`${build.quantization} occupe ${formatNumber(realPrecision, 2)} octet, échelles de quantisation comprises. 2 octets : non quantisé.`}
          />
          <Slider
            label="Tokens par conversation"
            value={tokens}
            min={250}
            max={32_000}
            step={250}
            format={(value) => formatNumber(value)}
            onChange={setTokens}
          />
          <Segmented<KvCacheType>
            label="Précision du KV cache"
            value={kvType}
            options={[
              { value: 'f16', label: '16 bits' },
              { value: 'q8_0', label: '8 bits' },
              { value: 'q4_0', label: '4 bits' },
            ]}
            onChange={setKvType}
          />
          <Slider
            label="Mémoire de travail"
            value={workingGb}
            min={0.5}
            max={1}
            step={0.1}
            format={(value) => `${formatNumber(value, 1)} Go`}
            onChange={setWorkingGb}
          />
        </section>

        <div>
          <p className="big-result" aria-live="polite">
            <span className="num">{formatNumber(result.conversations)}</span>
            conversation{result.conversations > 1 ? 's' : ''} de {formatNumber(tokens)} tokens en même temps
          </p>
          {result.fits ? null : (
            <p className="hint bad">
              Les poids seuls dépassent la mémoire : ce modèle ne se charge pas dans ce format.
            </p>
          )}
          <MemoryBar result={result} memoryBytes={memoryBytes} />

          <h2>Les trois modèles, mêmes hypothèses</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Modèle</th>
                  <th scope="col">Poids</th>
                  <th scope="col">KV par token</th>
                  <th scope="col">Par conversation</th>
                  <th scope="col">Conversations</th>
                </tr>
              </thead>
              <tbody>
                {catalog.models.map((candidate) => {
                  const format =
                    candidate.id === model.id
                      ? build
                      : candidate.builds.find((b) => catalog.installedBuilds.includes(b.id));
                  if (!format) return null;
                  const perToken = kvBytesPerToken(candidate.architecture, kvType);
                  const capacity = solveCapacity({
                    ...common,
                    params: candidate.architecture.textParams,
                    bytesPerParam: bytesPerParam(candidate.architecture, format),
                    kvBytesPerToken: perToken,
                    fixedBytesPerConversation: fixedBytesPerConversation(candidate.architecture),
                  });
                  return (
                    <tr key={candidate.id}>
                      <th scope="row">
                        {candidate.name} <span className="hint">{format.quantization}</span>
                      </th>
                      <td className="num">{formatGb(capacity.weightBytes)}</td>
                      <td className="num">{formatBytes(perToken)}</td>
                      <td className="num">{formatBytes(capacity.bytesPerConversation)}</td>
                      <td className="num">{formatNumber(capacity.conversations)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <h2>Le calcul face au moteur</h2>
          {loaded?.build.engine === 'vllm' && engine?.settings && announced !== null ? (
            <Reality
              architecture={loaded.model.architecture}
              name={loaded.model.name}
              kvCacheGb={engine.settings.kvCacheGb}
              announced={announced}
            />
          ) : (
            <p className="hint">
              Charge un modèle avec vLLM (envoie-lui un message) : il annonce combien de tokens tiennent dans
              son KV cache, et tu verras ici si la formule tombe juste.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function kvFormula(architecture: Architecture): string {
  const { cache } = architecture;
  return cache.kind === 'latent'
    ? `${cache.layers} couches × ${cache.latentDim} valeurs compressées`
    : `2 × ${cache.layers} couches × ${cache.kvHeads} têtes × ${cache.headDim}`;
}

interface EquationProps {
  result: CapacityResult;
  architecture: Architecture;
  precision: number;
  kvType: KvCacheType;
  tokens: number;
  memoryBytes: number;
  ratio: number;
}

/** La formule, avec sous chaque terme sa valeur du moment. */
function Equation({ result, architecture, precision, kvType, tokens, memoryBytes, ratio }: EquationProps) {
  const fixed = fixedBytesPerConversation(architecture);
  const terms = [
    {
      sign: '',
      name: 'Mémoire × part utilisable',
      value: formatGb(result.usableBytes),
      detail: `${formatGb(memoryBytes)} × ${formatNumber(ratio, 2)}`,
    },
    {
      sign: '=',
      name: 'Paramètres × octets par paramètre',
      value: formatGb(result.weightBytes),
      detail: `${formatParams(architecture.textParams)} × ${formatNumber(precision, 2)}`,
    },
    {
      sign: '+',
      name: 'KV cache par token × tokens par conversation × conversations',
      value: formatGb(result.bytesPerConversation * result.conversations),
      detail: `${formatBytes(kvBytesPerToken(architecture, kvType))} × ${formatNumber(tokens)} × ${formatNumber(result.conversations)}`,
    },
    {
      sign: '+',
      name: 'Mémoire de travail',
      value: formatGb(result.workingBytes),
      detail: 'tampons de calcul',
    },
  ];
  return (
    <section className="equation" aria-label="Formule">
      <ol>
        {terms.map((term) => (
          <li key={term.name}>
            <span className="sign" aria-hidden="true">
              {term.sign}
            </span>
            <div>
              <strong className="num">{term.value}</strong>
              <span>{term.name}</span>
              <small className="num">{term.detail}</small>
            </div>
          </li>
        ))}
      </ol>
      <p className="hint">
        KV cache par token : {kvFormula(architecture)} ×{' '}
        {formatNumber(kvType === 'f16' ? 2 : kvType === 'q8_0' ? 1.0625 : 0.5625, 2)} octet
        {kvType === 'q4_0' ? '' : 's'}.
        {fixed > 0
          ? ` S'y ajoutent ${formatBytes(fixed)} d'état fixe par conversation, propre aux couches récurrentes.`
          : ''}
      </p>
    </section>
  );
}

function MemoryBar({ result, memoryBytes }: { result: CapacityResult; memoryBytes: number }) {
  const share = (bytes: number) => `${Math.max(0, (bytes / memoryBytes) * 100)}%`;
  const kvUsed = result.bytesPerConversation * result.conversations;
  const free = Math.max(0, result.usableBytes - result.weightBytes - result.workingBytes - kvUsed);
  const cells = Math.min(MAX_CELLS, result.conversations);
  const parts = [
    { id: 'weights', label: 'Poids du modèle', bytes: Math.min(result.weightBytes, memoryBytes) },
    { id: 'working', label: 'Travail', bytes: result.workingBytes },
    { id: 'kv', label: 'KV cache', bytes: kvUsed },
    { id: 'free', label: 'Reste, trop petit pour une conversation', bytes: free },
    { id: 'reserve', label: 'Marge gardée', bytes: memoryBytes - result.usableBytes },
  ];
  return (
    <figure className="memory-bar">
      <div
        className="memory-track"
        role="img"
        aria-label="Répartition de la mémoire, détaillée dans la légende."
      >
        {parts.map((part) => (
          <span key={part.id} className={`memory-${part.id}`} style={{ width: share(part.bytes) }}>
            {part.id === 'kv' ? Array.from({ length: cells }, (_, index) => <i key={index} />) : null}
          </span>
        ))}
      </div>
      <figcaption>
        <ul className="legend">
          {parts
            .filter((part) => part.bytes > 0)
            .map((part) => (
              <li key={part.id}>
                <span className={`swatch memory-${part.id}`} /> {part.label}
                <b className="num">{formatGb(part.bytes)}</b>
              </li>
            ))}
        </ul>
      </figcaption>
    </figure>
  );
}

interface RealityProps {
  architecture: Architecture;
  name: string;
  kvCacheGb: number;
  announced: number;
}

function Reality({ architecture, name, kvCacheGb, announced }: RealityProps) {
  const predicted = Math.floor((kvCacheGb * 1e9) / kvBytesPerToken(architecture));
  const fixed = fixedBytesPerConversation(architecture);
  return (
    <div className="reality">
      <dl>
        <div>
          <dt>Formule</dt>
          <dd className="num">{formatNumber(predicted)} tokens</dd>
        </div>
        <div>
          <dt>Annoncé par vLLM</dt>
          <dd className="num">{formatNumber(announced)} tokens</dd>
        </div>
      </dl>
      <p className="hint">
        {name}, réserve de {formatNumber(kvCacheGb, 2)} Go.{' '}
        {fixed > 0
          ? `L'écart de ${formatGb(Math.max(0, predicted - announced) * kvBytesPerToken(architecture), 2)} est la place que vLLM garde pour l'état fixe des conversations.`
          : 'L’écart de quelques tokens vient du découpage en blocs de 16.'}
      </p>
    </div>
  );
}
