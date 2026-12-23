import type { ThinkingLevel } from '@lab/shared';
import { Play, RotateCcw, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Answer } from '../components/answer.tsx';
import { ErrorNote, PageHeader, Segmented } from '../components/controls.tsx';
import { EngineMark } from '../components/engine-mark.tsx';
import { BuildSelect } from '../components/model-picker.tsx';
import { SamplerSliders, THINKING_LABELS } from '../components/sampling-settings.tsx';
import { EXPERIMENTS, type Experiment, type Variant } from '../data/experiments.ts';
import { compareRows, requestFor, type SideResult } from '../lib/comparison.ts';
import { formatDate, formatNumber } from '../lib/format.ts';
import { isRunning, runGeneration, type Generation } from '../lib/generation.ts';
import { useLab } from '../lib/lab-context.tsx';
import { defaultSampling, findBuild } from '../lib/preferences.ts';
import { hrefOf } from '../lib/route.ts';
import {
  forgetComparison,
  readComparison,
  referenceComparison,
  storeComparison,
  toSavedComparison,
  type SavedComparison,
} from '../lib/saved-comparison.ts';

type SideId = 'a' | 'b';
const EMPTY: SideResult = { generations: [], gpuMemoryBytes: null };
const NO_RESULTS: Record<SideId, SideResult> = { a: EMPTY, b: EMPTY };

/** Ce qui a produit les résultats affichés : les champs ont pu être modifiés depuis. */
interface Trial {
  prompt: string;
  variants: Record<SideId, Variant>;
}

export function ComparePage({ experimentId }: { experimentId: string | null }) {
  const experiment = EXPERIMENTS.find(({ id }) => id === experimentId) ?? EXPERIMENTS[0];
  const [visited, setVisited] = useState<ReadonlySet<string>>(new Set());
  const [runningId, setRunningId] = useState<string | null>(null);
  if (!experiment) return null;
  if (!visited.has(experiment.id)) setVisited(new Set([...visited, experiment.id]));
  const running = EXPERIMENTS.find(({ id }) => id === runningId);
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
      {/* Une expérience visitée reste montée : changer d'onglet ne coupe pas une comparaison en cours. */}
      {EXPERIMENTS.filter(({ id }) => visited.has(id)).map((each) => (
        <div key={each.id} hidden={each.id !== experiment.id}>
          <Duel
            experiment={each}
            blockedBy={running && running.id !== each.id ? running.title : null}
            onRunningChange={(active) => setRunningId(active ? each.id : null)}
          />
        </div>
      ))}
    </div>
  );
}

interface DuelProps {
  experiment: Experiment;
  /** Titre de l'expérience qui occupe déjà le moteur. */
  blockedBy: string | null;
  onRunningChange: (running: boolean) => void;
}

function Duel({ experiment, blockedBy, onRunningChange }: DuelProps) {
  const { catalog, live } = useLab();
  const reference = referenceComparison(experiment);
  const [saved, setSaved] = useState(() => readComparison(catalog, experiment.id) ?? reference);
  const [prompt, setPrompt] = useState(saved?.prompt ?? experiment.prompt);
  const [variants, setVariants] = useState<Trial['variants']>(
    saved?.variants ?? { a: experiment.a, b: experiment.b },
  );
  const [trial, setTrial] = useState<Trial>({ prompt, variants });
  const [results, setResults] = useState<Record<SideId, SideResult>>(saved?.results ?? NO_RESULTS);
  const [storeFailed, setStoreFailed] = useState(false);
  const [current, setCurrent] = useState<SideId | null>(null);
  const abort = useRef<AbortController | null>(null);
  const gpuMemory = useRef<number | null>(null);

  useEffect(() => {
    gpuMemory.current = live?.system.gpuMemoryBytes ?? null;
  }, [live]);
  useEffect(() => () => abort.current?.abort(), []);

  const show = (comparison: SavedComparison) => {
    setSaved(comparison);
    setPrompt(comparison.prompt);
    setVariants(comparison.variants);
    setTrial(comparison);
    setResults(comparison.results);
  };

  const run = async () => {
    const controller = new AbortController();
    abort.current = controller;
    const collected = { ...NO_RESULTS };
    const update = (side: SideId, change: Partial<SideResult>) => {
      collected[side] = { ...collected[side], ...change };
      setResults({ ...collected });
    };
    setTrial({ prompt, variants });
    setSaved(null);
    setStoreFailed(false);
    setResults(NO_RESULTS);
    onRunningChange(true);
    // Un identifiant neuf vide le cache de préfixe : le premier envoi part vraiment à froid.
    const document = experiment.document
      ? `Dossier ${crypto.randomUUID()}\n\n${experiment.document}`
      : undefined;
    try {
      for (const side of ['a', 'b'] as const) {
        setCurrent(side);
        const request = requestFor(catalog, variants[side], prompt, document);
        for (let index = 0; index < (experiment.repeats ?? 1); index += 1) {
          const previous = collected[side].generations;
          const onChange = (generation: Generation) =>
            update(side, { generations: [...previous, generation] });
          const final = await runGeneration(request, controller.signal, onChange);
          // Inutile de lancer la suite d'une comparaison incomplète.
          if (final.phase !== 'done') return;
        }
        update(side, { gpuMemoryBytes: gpuMemory.current });
      }
      const comparison = toSavedComparison({
        finishedAt: new Date().toISOString(),
        chip: catalog.hardware.chip,
        prompt,
        variants,
        results: {
          a: withoutSession(collected.a),
          b: withoutSession(collected.b),
        },
      });
      setSaved(comparison);
      setStoreFailed(!comparison || !storeComparison(catalog, experiment.id, comparison));
    } finally {
      setCurrent(null);
      onRunningChange(false);
    }
  };

  const finished = [...results.a.generations, ...results.b.generations];
  const complete =
    current === null &&
    results.b.generations.length > 0 &&
    finished.every((generation) => generation.phase === 'done');
  const outdated =
    finished.length > 0 &&
    current === null &&
    (prompt !== trial.prompt || variants.a !== trial.variants.a || variants.b !== trial.variants.b);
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
            disabled={prompt.trim() === '' || missing.length > 0 || blockedBy !== null}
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

      {blockedBy ? (
        <p className="hint" role="status">
          La comparaison « {blockedBy} » est en cours : attends sa fin pour lancer celle-ci.
        </p>
      ) : null}
      {storeFailed ? (
        <ErrorNote message="Cet essai n’a pas pu être enregistré : il disparaîtra au rechargement de la page." />
      ) : null}
      {current === null && finished.length > 0 ? (
        <p className="trial-origin">
          <span>
            {saved
              ? `${saved === reference ? 'Essai de référence' : 'Ton dernier essai'}, ${formatDate(saved.finishedAt)} sur ${saved.chip}.`
              : 'Essai incomplet, non enregistré.'}
          </span>
          {reference && saved !== reference ? (
            <button
              type="button"
              className="button"
              onClick={() => {
                forgetComparison(catalog, experiment.id);
                setStoreFailed(false);
                show(reference);
              }}
            >
              <RotateCcw aria-hidden="true" /> Revenir à l’essai de référence
            </button>
          ) : null}
        </p>
      ) : null}
      {outdated ? (
        <p className="hint" role="status">
          Réglages modifiés : les résultats affichés datent d’avant. Relance pour les mettre à jour.
        </p>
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
                <th scope="col">{trial.variants.a.label}</th>
                <th scope="col">{trial.variants.b.label}</th>
                <th scope="col">
                  {trial.variants.b.label} face à {trial.variants.a.label}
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

/** Les latences de session décrivent la conversation en cours, elles n'ont plus de sens une fois relues. */
const withoutSession = (side: SideResult): SideResult => ({
  ...side,
  generations: side.generations.map((generation) => ({ ...generation, session: null })),
});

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
