import { decodeCeiling, entropyBits, quantizeAffine, resample, type SamplerSettings } from '@lab/shared';
import { Play, Square } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ErrorNote, PageHeader, Slider } from '../components/controls.tsx';
import { SamplerSliders } from '../components/sampling-settings.tsx';
import { TokenView } from '../components/token-view.tsx';
import { useWidth } from '../components/use-size.ts';
import { CONCEPTS } from '../data/concepts.ts';
import realWeights from '../data/real-weights.json';
import recorded from '../data/recorded-tokens.json';
import { formatGb, formatNumber, formatPercent, formatRate, visibleToken } from '../lib/format.ts';
import { isRunning, runGeneration, type Generation, type GeneratedToken } from '../lib/generation.ts';
import { useLab } from '../lib/lab-context.tsx';

const TOP_LOGPROBS = 20;
const RECORDED_TOKENS: GeneratedToken[] = recorded.tokens.map((token) => ({ kind: 'answer', ...token }));

export function ConceptsPage() {
  return (
    <div className="page">
      <PageHeader title="Concepts">
        Bouge les réglages : les calculs se font ici, sur de vraies données.
      </PageHeader>
      <SamplingLab />
      <QuantizationLab />
      <section className="glossary">
        <h2>Les mots à connaître</h2>
        <dl>
          {CONCEPTS.map((concept) => (
            <div key={concept.term}>
              <dt>{concept.term}</dt>
              <dd>
                <p>{concept.text}</p>
                <a href={concept.link.href}>{concept.link.label}</a>
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

function SamplingLab() {
  const lab = useLab();
  const { model, build } = lab;
  const [prompt, setPrompt] = useState(recorded.prompt);
  const [generation, setGeneration] = useState<Generation | null>(null);
  const [selected, setSelected] = useState(5);
  const [sampler, setSampler] = useState<SamplerSettings>({ temperature: 1, topP: 1, topK: 0, minP: 0 });
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const running = generation !== null && isRunning(generation);
  const tokens = generation && generation.tokens.length > 0 ? generation.tokens : RECORDED_TOKENS;
  const token = tokens[Math.min(selected, tokens.length - 1)];
  const candidates = useMemo(() => resample(token?.alternatives ?? [], sampler), [token, sampler]);
  const kept = candidates.filter((candidate) => candidate.probability > 0);

  const generate = async () => {
    const controller = new AbortController();
    abort.current = controller;
    setSelected(0);
    await runGeneration(
      {
        buildId: build.id,
        settings: lab.settingsOf(build),
        sampling: { ...lab.samplingOf(model), maxTokens: 48 },
        thinking: 'off',
        topLogprobs: TOP_LOGPROBS,
        messages: [{ role: 'user', content: prompt }],
      },
      controller.signal,
      setGeneration,
    );
  };

  return (
    <section className="lab">
      <h2>Comment le modèle choisit le prochain token</h2>
      <p>
        À chaque pas, le modèle donne une probabilité à tous les tokens de son vocabulaire. Choisis un token
        dans la phrase, puis bouge les réglages pour voir qui reste en course.
      </p>
      <form
        className="lab-prompt"
        onSubmit={(event) => {
          event.preventDefault();
          void generate();
        }}
      >
        <input
          type="text"
          value={prompt}
          aria-label="Prompt"
          onChange={(event) => setPrompt(event.target.value)}
        />
        {running ? (
          <button type="button" className="button" onClick={() => abort.current?.abort()}>
            <Square aria-hidden="true" /> Arrêter
          </button>
        ) : (
          <button type="submit" className="button" disabled={prompt.trim() === ''}>
            <Play aria-hidden="true" /> Générer avec {model.name}
          </button>
        )}
      </form>
      {generation?.error ? <ErrorNote message={generation.error} /> : null}
      <TokenView
        tokens={tokens}
        selected={Math.min(selected, tokens.length - 1)}
        onSelect={setSelected}
        label="Phrase par token"
      />
      <p className="hint">
        {generation && generation.tokens.length > 0
          ? 'Généré à l’instant.'
          : `Enregistré avec ${recorded.model}, température ${formatNumber(recorded.temperature, 1)}.`}{' '}
        Plus le fond est marqué, plus le modèle a hésité.
      </p>
      <div className="lab-split">
        <div className="lab-controls">
          <SamplerSliders sampling={sampler} onChange={(change) => setSampler({ ...sampler, ...change })} />
        </div>
        <div>
          <p className="lab-summary" aria-live="polite">
            <strong className="num">{kept.length}</strong> candidat{kept.length > 1 ? 's' : ''} en course sur{' '}
            {candidates.length}, hésitation de{' '}
            <strong className="num">{formatNumber(entropyBits(kept.map((c) => c.probability)), 1)}</strong>{' '}
            bits
          </p>
          <ol className="candidates" aria-label="Candidats pour le token choisi">
            {candidates.map((candidate, index) => (
              <li key={index} className={candidate.probability === 0 ? 'out' : undefined}>
                <code className={candidate.token === token?.text ? 'chosen' : undefined}>
                  {visibleToken(candidate.token)}
                </code>
                <span className="candidate-track">
                  <span style={{ width: `${candidate.probability * 100}%` }} />
                  <i
                    style={{ left: `${candidate.baseProbability * 100}%` }}
                    title="Probabilité donnée par le modèle"
                  />
                </span>
                <span className="num">
                  {candidate.excludedBy
                    ? { topK: 'top-k', topP: 'top-p', minP: 'min-p' }[candidate.excludedBy]
                    : formatPercent(candidate.probability, 1)}
                </span>
              </li>
            ))}
          </ol>
          <p className="hint">
            Le trait vertical marque la probabilité donnée par le modèle. Le moteur ne renvoie que ses{' '}
            {TOP_LOGPROBS} meilleurs candidats, ramenés ici à 100 % : les barres dépassent donc un peu les
            traits.
          </p>
        </div>
      </div>
    </section>
  );
}

const GROUP_SIZE = 64;
const PLOT_HEIGHT = 220;
const PLOT_LEFT = 52;

function QuantizationLab() {
  const { catalog, model } = useLab();
  const [bits, setBits] = useState(4);
  const [ref, width] = useWidth();
  const result = useMemo(() => quantizeAffine(realWeights.weights, bits, GROUP_SIZE), [bits]);
  const group = realWeights.weights.slice(0, GROUP_SIZE);
  const min = Math.min(...group);
  const max = Math.max(...group);
  const x = (index: number) =>
    PLOT_LEFT + 8 + (index / (GROUP_SIZE - 1)) * Math.max(0, width - PLOT_LEFT - 16);
  const y = (value: number) => 10 + (1 - (value - min) / (max - min)) * (PLOT_HEIGHT - 20);
  const { architecture } = model;
  const sizeBytes = (architecture.textParams * result.effectiveBits) / 8;
  const reference = model.builds[0];
  const ceiling = reference
    ? decodeCeiling({
        bandwidthBytesPerSecond: catalog.hardware.bandwidthBytesPerSecond,
        architecture,
        build: { ...reference, textWeightBytes: sizeBytes },
      })
    : null;
  // Au-delà de 32 niveaux, les lignes se touchent et ne montrent plus rien.
  const levels =
    result.levels <= 32
      ? Array.from({ length: result.levels }, (_, i) => min + (i / (result.levels - 1)) * (max - min))
      : [];

  return (
    <section className="lab">
      <h2>Ce que la quantisation fait aux poids</h2>
      <p>
        Chaque groupe de {GROUP_SIZE} poids est ramené sur une petite grille de valeurs. Moins de bits, moins
        de lignes : chaque poids saute plus loin de sa vraie valeur.
      </p>
      <div className="lab-split">
        <div className="lab-controls">
          <Slider
            label="Bits par poids"
            value={bits}
            min={2}
            max={8}
            step={1}
            onChange={setBits}
            hint={`${result.levels} valeurs possibles par groupe.`}
          />
          <dl className="quant-facts">
            <div>
              <dt>Erreur moyenne</dt>
              <dd className="num">{formatPercent(result.relativeError, 1)}</dd>
            </div>
            <div>
              <dt>Bits réels, échelles comprises</dt>
              <dd className="num">{formatNumber(result.effectiveBits, 1)}</dd>
            </div>
            <div>
              <dt>{model.name} pèserait</dt>
              <dd className="num">{formatGb(sizeBytes)}</dd>
            </div>
            <div>
              <dt>Débit théorique</dt>
              <dd className="num">{formatRate(ceiling)} tok/s</dd>
            </div>
            <div>
              <dt>Tient dans le GPU</dt>
              <dd>{sizeBytes + 1e9 < catalog.hardware.gpuBudgetBytes ? 'oui' : 'non'}</dd>
            </div>
          </dl>
        </div>
        <figure className="chart" ref={ref}>
          <ul className="legend">
            <li>
              <svg className="series-key" width="12" height="12" aria-hidden="true">
                <circle className="weight-before" cx="6" cy="6" r="3.5" />
              </svg>
              Poids d’origine
            </li>
            <li>
              <svg className="series-key" width="12" height="12" aria-hidden="true">
                <circle className="weight-after" cx="6" cy="6" r="3.5" />
              </svg>
              Après quantisation
            </li>
          </ul>
          <svg
            width={width}
            height={PLOT_HEIGHT}
            role="img"
            aria-label={`${GROUP_SIZE} poids avant et après quantisation à ${bits} bits`}
          >
            {levels.map((level) => (
              <line key={level} className="grid" x1={PLOT_LEFT} x2={width} y1={y(level)} y2={y(level)} />
            ))}
            {[max, 0, min].map((value) => (
              <text key={value} className="tick" x={PLOT_LEFT - 8} y={y(value)} dy="0.32em" textAnchor="end">
                {formatNumber(value, 3)}
              </text>
            ))}
            {group.map((weight, index) => {
              const restored = result.restored[index] ?? weight;
              return (
                <g key={index}>
                  <line
                    className="weight-shift"
                    x1={x(index)}
                    x2={x(index)}
                    y1={y(weight)}
                    y2={y(restored)}
                  />
                  <circle className="weight-before" cx={x(index)} cy={y(weight)} r={3.5} />
                  <circle className="weight-after" cx={x(index)} cy={y(restored)} r={3.5} />
                </g>
              );
            })}
          </svg>
          <figcaption className="hint">
            {GROUP_SIZE} vrais poids, erreur calculée sur {realWeights.weights.length}. Source :{' '}
            {realWeights.source}.
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
