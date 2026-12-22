import type { ThinkingLevel } from '@lab/shared';
import { Play, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Answer } from '../components/answer.tsx';
import { ErrorNote, PageHeader, Segmented } from '../components/controls.tsx';
import { EngineMark } from '../components/engine-mark.tsx';
import { BuildSelect } from '../components/model-picker.tsx';
import { SamplerSliders, THINKING_LABELS } from '../components/sampling-settings.tsx';
import { EXPERIMENTS, type Experiment, type Variant } from '../data/experiments.ts';
import { compareRows, requestFor, type SideResult } from '../lib/comparison.ts';
import { formatNumber } from '../lib/format.ts';
import { isRunning, NEW_GENERATION, runGeneration, type Generation } from '../lib/generation.ts';
import { useLab } from '../lib/lab-context.tsx';
import { defaultSampling, findBuild } from '../lib/preferences.ts';
import { hrefOf } from '../lib/route.ts';

type SideId = 'a' | 'b';
const EMPTY: SideResult = { generations: [], gpuMemoryBytes: null };

export function ComparePage({ experimentId }: { experimentId: string | null }) {
  const experiment = EXPERIMENTS.find(({ id }) => id === experimentId) ?? EXPERIMENTS[0];
  if (!experiment) return null;
  return (
    <div className="page">
      <PageHeader title="Comparer">
        Deux réglages, une même question, l’un après l’autre pour que chacun ait tout le GPU.
      </PageHeader>
      <nav className="tabs" aria-label="Expériences">
        {EXPERIMENTS.map(({ id, title }) => (
          <a key={id} href={hrefOf('comparer', id)} aria-current={id === experiment.id ? 'page' : undefined}>
            {title}
          </a>
        ))}
      </nav>
      <Duel key={experiment.id} experiment={experiment} />
    </div>
  );
}

function Duel({ experiment }: { experiment: Experiment }) {
  const { catalog, live } = useLab();
  const [prompt, setPrompt] = useState(experiment.prompt);
  const [variants, setVariants] = useState({ a: experiment.a, b: experiment.b });
  const [results, setResults] = useState({ a: EMPTY, b: EMPTY });
  const [current, setCurrent] = useState<SideId | null>(null);
  const abort = useRef<AbortController | null>(null);
  const gpuMemory = useRef<number | null>(null);

  useEffect(() => {
    gpuMemory.current = live?.system.gpuMemoryBytes ?? null;
  }, [live]);
  useEffect(() => () => abort.current?.abort(), []);

  const setGeneration = (side: SideId, index: number, generation: Generation) =>
    setResults((previous) => {
      const generations = [...previous[side].generations];
      generations[index] = generation;
      return { ...previous, [side]: { ...previous[side], generations } };
    });

  const run = async () => {
    const controller = new AbortController();
    abort.current = controller;
    setResults({ a: EMPTY, b: EMPTY });
    // Un identifiant neuf vide le cache de préfixe : le premier envoi part vraiment à froid.
    const document = experiment.document
      ? `Dossier ${crypto.randomUUID()}\n\n${experiment.document}`
      : undefined;
    try {
      for (const side of ['a', 'b'] as const) {
        setCurrent(side);
        const request = requestFor(catalog, variants[side], prompt, document);
        for (let index = 0; index < (experiment.repeats ?? 1); index += 1) {
          setGeneration(side, index, NEW_GENERATION);
          const final = await runGeneration(request, controller.signal, (g) => setGeneration(side, index, g));
          // Inutile de lancer la suite d'une comparaison incomplète.
          if (final.phase !== 'done') return;
        }
        const measured = gpuMemory.current;
        setResults((previous) => ({ ...previous, [side]: { ...previous[side], gpuMemoryBytes: measured } }));
      }
    } finally {
      setCurrent(null);
    }
  };

  const finished = [...results.a.generations, ...results.b.generations];
  const complete =
    current === null &&
    results.b.generations.length > 0 &&
    finished.every((generation) => generation.phase === 'done');
  const missing = (['a', 'b'] as const).flatMap((side) => {
    const { buildId } = variants[side];
    return catalog.installedBuilds.includes(buildId)
      ? []
      : [findBuild(catalog, buildId)?.model.name ?? buildId];
  });

  return (
    <>
      <p className="lede">{experiment.watch}</p>
      <div className="duel-prompt">
        <label className="field">
          <span className="field-label">Question posée des deux côtés</span>
          <textarea
            rows={2}
            value={prompt}
            disabled={current !== null}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </label>
        {current === null ? (
          <button
            type="button"
            className="button primary"
            disabled={prompt.trim() === '' || missing.length > 0}
            onClick={() => void run()}
          >
            <Play aria-hidden="true" /> Lancer la comparaison
          </button>
        ) : (
          <button type="button" className="button" onClick={() => abort.current?.abort()}>
            <Square aria-hidden="true" /> Arrêter
          </button>
        )}
      </div>
      {experiment.document ? (
        <details className="document">
          <summary>Document envoyé avec la question</summary>
          <pre>{experiment.document}</pre>
        </details>
      ) : null}
      {missing.length > 0 ? (
        <ErrorNote message={`Pas installé : ${missing.join(', ')}. Voir la page Modèles.`} />
      ) : null}

      <div className="duel">
        {(['a', 'b'] as const).map((side) => (
          <Side
            key={side}
            variant={variants[side]}
            result={results[side]}
            waiting={current === 'a' && side === 'b'}
            locked={current !== null}
            onChange={(variant) => setVariants((previous) => ({ ...previous, [side]: variant }))}
          />
        ))}
      </div>

      {results.a.generations.some((g) => g.metrics) ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Mesure</th>
                <th scope="col">{variants.a.label}</th>
                <th scope="col">{variants.b.label}</th>
                <th scope="col">
                  {variants.b.label} face à {variants.a.label}
                </th>
              </tr>
            </thead>
            <tbody>
              {compareRows(results.a, results.b).map((row) => (
                <tr key={row.label}>
                  <th scope="row">{row.label}</th>
                  <td className="num">{row.a}</td>
                  <td className="num">{row.b}</td>
                  <td className="num">{row.change}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {complete ? (
        <section className="lesson">
          <h2>Pourquoi</h2>
          <p>{experiment.lesson}</p>
        </section>
      ) : null}
    </>
  );
}

interface SideProps {
  variant: Variant;
  result: SideResult;
  waiting: boolean;
  locked: boolean;
  onChange: (variant: Variant) => void;
}

function Side({ variant, result, waiting, locked, onChange }: SideProps) {
  const { catalog } = useLab();
  const choice = findBuild(catalog, variant.buildId);
  if (!choice) return <ErrorNote message={`Format inconnu : ${variant.buildId}`} />;
  const { model, build } = choice;
  const sampling = { ...defaultSampling(model), ...variant.sampling };

  return (
    <section className={`side edge-${build.engine}`} aria-label={variant.label}>
      <header>
        <h2>{variant.label}</h2>
        <p className="turn-meta">
          <EngineMark engine={build.engine} />
          <span>{model.name}</span>
          <span>température {formatNumber(sampling.temperature, 1)}</span>
          {sampling.minP > 0 ? <span>min-p {formatNumber(sampling.minP, 2)}</span> : null}
          {variant.thinking === 'off' ? null : (
            <span>réflexion {THINKING_LABELS[variant.thinking].toLowerCase()}</span>
          )}
          {variant.settings?.kvCacheType ? <span>KV {variant.settings.kvCacheType}</span> : null}
        </p>
      </header>
      <details className="side-settings">
        <summary>Changer les réglages</summary>
        <fieldset disabled={locked}>
          <BuildSelect
            label="Modèle et moteur"
            value={variant.buildId}
            onChange={(buildId) => {
              const next = findBuild(catalog, buildId);
              const thinking = next?.model.thinkingLevels.includes(variant.thinking)
                ? variant.thinking
                : 'off';
              onChange({ ...variant, buildId, thinking, label: next ? next.model.name : variant.label });
            }}
          />
          <SamplerSliders
            sampling={sampling}
            onChange={(change) => onChange({ ...variant, sampling: { ...variant.sampling, ...change } })}
          />
          {model.thinkingLevels.length > 1 ? (
            <Segmented<ThinkingLevel>
              label="Réflexion"
              value={variant.thinking}
              options={model.thinkingLevels.map((level) => ({ value: level, label: THINKING_LABELS[level] }))}
              onChange={(thinking) => onChange({ ...variant, thinking })}
            />
          ) : null}
        </fieldset>
      </details>
      {result.generations.length === 0 ? (
        <p className="hint">{waiting ? 'En attente de l’autre côté.' : 'Pas encore lancé.'}</p>
      ) : (
        result.generations.map((generation, index) => (
          <div key={index} className={isRunning(generation) ? 'draw running' : 'draw'}>
            <Answer generation={generation} showProbabilities={false} />
          </div>
        ))
      )}
    </section>
  );
}
