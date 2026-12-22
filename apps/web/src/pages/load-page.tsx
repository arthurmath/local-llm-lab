import {
  CONCURRENCY_LEVELS,
  effectiveContextTokens,
  ENGINE_LABELS,
  kvBytesPerToken,
  launchMemoryBytes,
  type BenchmarkRun,
  type EngineSettings,
  type LevelResult,
} from '@lab/shared';
import { Play, Square, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ErrorNote, PageHeader, Slider, Switch } from '../components/controls.tsx';
import { Legend, LineChart, SeriesKey, type Series } from '../components/line-chart.tsx';
import { BuildSelect } from '../components/model-picker.tsx';
import { Waterfall } from '../components/waterfall.tsx';
import { getJson, remove } from '../lib/api.ts';
import { contextFor, runBenchmark, type BenchmarkProgress } from '../lib/benchmark.ts';
import {
  formatDate,
  formatGb,
  formatMs,
  formatMsTick,
  formatNumber,
  formatPercent,
  formatRate,
} from '../lib/format.ts';
import { useLab } from '../lib/lab-context.tsx';
import { findBuild } from '../lib/preferences.ts';

const MAX_COMPARED = 2;

export function LoadPage() {
  const lab = useLab();
  const { catalog } = lab;
  const [buildId, setBuildId] = useState(lab.build.id);
  const [levels, setLevels] = useState<number[]>([...CONCURRENCY_LEVELS]);
  const [outputTokens, setOutputTokens] = useState(64);
  const [promptTokens, setPromptTokens] = useState(64);
  const [slots, setSlots] = useState<Record<string, number>>({});
  const [progress, setProgress] = useState<BenchmarkProgress | null>(null);
  const [runs, setRuns] = useState<BenchmarkRun[]>([]);
  const [compared, setCompared] = useState<string[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const running = progress?.phase === 'loading' || progress?.phase === 'running';

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      setRuns(await getJson<BenchmarkRun[]>('/api/benchmarks', signal));
      setHistoryError(null);
    } catch (error) {
      if (!signal?.aborted) setHistoryError(error instanceof Error ? error.message : String(error));
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- l'état change après la réponse du serveur, pas pendant l'effet.
    void refresh(controller.signal);
    return () => {
      controller.abort();
      abort.current?.abort();
    };
  }, [refresh]);

  const choice = findBuild(catalog, buildId);
  if (!choice) return null;
  const { model, build } = choice;
  // Le parallélisme par défaut de chaque moteur dans cette app : 32 pour vLLM, 4 places fixes pour Ollama.
  const maxParallel = slots[buildId] ?? (build.engine === 'vllm' ? 32 : (build.settings?.maxParallel ?? 4));
  const settings: EngineSettings = {
    ...lab.settingsOf(build),
    maxParallel,
    contextTokens: contextFor(promptTokens, outputTokens),
  };
  const required = launchMemoryBytes(model.architecture, build, settings);
  const tooBig = required > catalog.hardware.gpuBudgetBytes;
  const kvTokens = (settings.kvCacheGb * 1e9) / kvBytesPerToken(model.architecture);
  const fitting = Math.floor(kvTokens / (promptTokens + outputTokens));

  const start = async () => {
    const controller = new AbortController();
    abort.current = controller;
    const final = await runBenchmark(
      { buildId, settings, levels, outputTokens, promptTokens },
      controller.signal,
      setProgress,
    );
    const { run } = final;
    if (!run) return;
    await refresh();
    // Le nouvel essai reste à l'écran face au dernier essai de l'autre moteur, s'il porte sur le même modèle.
    const rival = runs.find((other) => {
      const found = findBuild(catalog, other.buildId);
      return found?.model.id === model.id && found.build.engine !== build.engine;
    });
    setCompared([run.id, ...(rival ? [rival.id] : [])]);
  };

  const shown = compared.length > 0 ? runs.filter((run) => compared.includes(run.id)) : runs.slice(0, 1);

  return (
    <div className="page">
      <PageHeader title="Charge">
        Envoie des vagues de requêtes simultanées et regarde qui attend. Chaque vague commence quand la
        précédente est finie.
      </PageHeader>

      <div className="load-form">
        <BuildSelect label="Modèle et moteur" value={buildId} onChange={setBuildId} disabled={running} />
        <fieldset className="field" disabled={running}>
          <legend>Requêtes simultanées</legend>
          <div className="chips">
            {CONCURRENCY_LEVELS.map((level) => (
              <label key={level}>
                <input
                  type="checkbox"
                  checked={levels.includes(level)}
                  onChange={(event) =>
                    setLevels(
                      event.target.checked
                        ? [...levels, level].sort((a, b) => a - b)
                        : levels.filter((other) => other !== level),
                    )
                  }
                />
                <span className="num">{level}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <Slider
          label="Tokens générés par requête"
          value={outputTokens}
          min={16}
          max={512}
          step={16}
          disabled={running}
          onChange={setOutputTokens}
        />
        <Slider
          label="Tokens de prompt par requête"
          value={promptTokens}
          min={64}
          max={2048}
          step={64}
          disabled={running}
          onChange={setPromptTokens}
        />
        <Slider
          label="Requêtes traitées ensemble"
          value={maxParallel}
          min={1}
          max={32}
          step={1}
          disabled={running}
          onChange={(value) => setSlots({ ...slots, [buildId]: value })}
          hint={
            build.engine === 'vllm'
              ? `Le KV cache de ${formatNumber(settings.kvCacheGb, 2)} Go contient environ ${fitting} requêtes de cette taille.`
              : `Chaque place réserve ${formatNumber(effectiveContextTokens(build, settings))} tokens de contexte.`
          }
        />
        <div className="load-start">
          {running ? (
            <button type="button" className="button" onClick={() => abort.current?.abort()}>
              <Square aria-hidden="true" /> Arrêter
            </button>
          ) : (
            <button
              type="button"
              className="button primary"
              disabled={levels.length === 0 || tooBig || !lab.isInstalled(build)}
              onClick={() => void start()}
            >
              <Play aria-hidden="true" /> Lancer le test
            </button>
          )}
          <p className={tooBig ? 'hint bad' : 'hint'}>
            {formatGb(required)} à réserver sur {formatGb(catalog.hardware.gpuBudgetBytes)}
            {tooBig ? ' : réduis les places ou les tokens.' : '.'}
          </p>
        </div>
      </div>

      {progress ? (
        <Wave progress={progress} levels={levels} engine={build.engine} outputTokens={outputTokens} />
      ) : null}

      {historyError ? <ErrorNote message={historyError} /> : null}
      {shown.length > 0 ? <Results runs={shown} /> : null}
      {runs.length > 0 ? (
        <section className="history">
          <h2>Essais enregistrés</h2>
          <p className="hint">Coche deux essais pour les superposer.</p>
          <ul>
            {runs.map((run) => {
              const checked = shown.some(({ id }) => id === run.id);
              return (
                <li key={run.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        const ids = shown.map(({ id }) => id);
                        setCompared(
                          checked
                            ? ids.filter((id) => id !== run.id)
                            : [run.id, ...ids].slice(0, MAX_COMPARED),
                        );
                      }}
                    />
                    <RunName run={run} />
                  </label>
                  <span className="hint num">
                    {run.outputTokens} tokens générés, {run.promptTokens} lus, {run.settings.maxParallel}{' '}
                    places, {formatDate(run.startedAt)}
                  </span>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Supprimer l'essai du ${formatDate(run.startedAt)}`}
                    onClick={() =>
                      void remove(`/api/benchmarks/${run.id}`)
                        .then(() => refresh())
                        .catch((error: unknown) =>
                          setHistoryError(error instanceof Error ? error.message : String(error)),
                        )
                    }
                  >
                    <Trash2 aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

interface WaveProps {
  progress: BenchmarkProgress;
  levels: readonly number[];
  engine: 'vllm' | 'ollama';
  outputTokens: number;
}

function Wave({ progress, levels, engine, outputTokens }: WaveProps) {
  const { phase, concurrency, traces, error } = progress;
  const received = traces.reduce((sum, trace) => sum + trace.tokens, 0);
  return (
    <section className="wave" aria-label="Vague en cours">
      <h2>
        {phase === 'loading'
          ? 'Chargement du modèle…'
          : concurrency === null
            ? 'Requête de chauffe…'
            : `${concurrency} requête${concurrency > 1 ? 's' : ''} simultanée${concurrency > 1 ? 's' : ''}`}
      </h2>
      <p className="hint num">
        {phase === 'stopped' ? 'Test arrêté. ' : ''}
        {concurrency === null
          ? `Paliers prévus : ${levels.join(', ')}.`
          : `${formatNumber(received)} tokens reçus sur ${formatNumber(concurrency * outputTokens)}.`}
      </p>
      {error ? <ErrorNote message={error} /> : null}
      {traces.length > 0 ? <Waterfall traces={traces} engine={engine} /> : null}
    </section>
  );
}

function RunName({ run }: { run: BenchmarkRun }) {
  const { catalog } = useLab();
  const choice = findBuild(catalog, run.buildId);
  if (!choice) return <span>{run.buildId}</span>;
  return (
    <span className="engine-mark">
      <span className={`engine-dot engine-${choice.build.engine}`} aria-hidden="true" />
      {choice.model.name}, {ENGINE_LABELS[choice.build.engine]} {choice.build.quantization}
    </span>
  );
}

function Results({ runs }: { runs: readonly BenchmarkRun[] }) {
  const { catalog } = useLab();
  const [ceiling, setCeiling] = useState(false);
  const levels = [...new Set(runs.flatMap((run) => run.levels.map((level) => level.concurrency)))].sort(
    (a, b) => a - b,
  );
  const seen = new Set<string>();
  const entries = runs.map((run) => {
    const choice = findBuild(catalog, run.buildId);
    const engine = choice?.build.engine ?? 'vllm';
    // Deux essais du même moteur gardent sa couleur : c'est le trait qui les distingue.
    const dashed = seen.has(engine);
    seen.add(engine);
    const sameModel = runs.every((other) => findBuild(catalog, other.buildId)?.model.id === choice?.model.id);
    const label = `${ENGINE_LABELS[engine]}${sameModel ? '' : `, ${choice?.model.name ?? run.buildId}`}${
      dashed ? `, ${formatDate(run.startedAt)}` : ''
    }`;
    return { run, label, dashed, color: `var(--${engine})` };
  });
  const seriesOf = (pick: (level: LevelResult) => number | null | undefined): Series[] =>
    entries.map(({ run, label, dashed, color }) => ({
      id: run.id,
      label,
      color,
      dashed,
      values: levels.map((level) => {
        const result = run.levels.find((candidate) => candidate.concurrency === level);
        return result ? (pick(result) ?? null) : null;
      }),
    }));
  const throughput = seriesOf((level) => level.totalTokensPerSecond);
  const theory: Series[] = ceiling
    ? entries.map(({ run, label }) => ({
        id: `${run.id}-theorie`,
        label: `Plafond théorique ${label}`,
        color: 'var(--muted)',
        dashed: true,
        bare: true,
        values: levels.map(
          (level) => run.levels.find((l) => l.concurrency === level)?.theoreticalTokensPerSecond ?? null,
        ),
      }))
    : [];
  const chart = { categories: levels.map(String), categoryLabel: 'requêtes' };

  return (
    <section className="results">
      <div className="results-head">
        <h2>Résultats</h2>
        {entries.length > 1 || ceiling ? <Legend series={[...throughput, ...theory]} /> : null}
        <Switch label="Afficher le plafond théorique" checked={ceiling} onChange={setCeiling} />
      </div>
      <div className="chart-grid">
        <LineChart
          title="Débit total, en tokens/s"
          {...chart}
          series={[...theory, ...throughput]}
          format={(value) => `${formatRate(value)} tok/s`}
          formatTick={(value) => formatNumber(value)}
        />
        <LineChart
          title="Vitesse ressentie par chaque utilisateur, en tokens/s"
          {...chart}
          series={seriesOf((level) => level.perRequestTokensPerSecond?.mean)}
          format={(value) => `${formatRate(value)} tok/s`}
          formatTick={(value) => formatNumber(value)}
        />
        <LineChart
          title="Attente du premier token, p95"
          {...chart}
          series={seriesOf((level) => level.ttftMs?.p95)}
          format={formatMs}
          formatTick={formatMsTick}
        />
        <LineChart
          title="Durée complète d’une réponse, p95"
          {...chart}
          series={seriesOf((level) => level.latencyMs?.p95)}
          format={formatMs}
          formatTick={formatMsTick}
        />
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Requêtes</th>
              <th scope="col" className="left">
                Essai
              </th>
              <th scope="col">Débit total</th>
              <th scope="col">Théorique</th>
              <th scope="col">Par requête</th>
              <th scope="col">TTFT p50</th>
              <th scope="col">TTFT p95</th>
              <th scope="col">Latence p50</th>
              <th scope="col">Latence p95</th>
            </tr>
          </thead>
          <tbody>
            {levels.flatMap((level) =>
              entries.flatMap(({ run, label, dashed, color }) => {
                const result = run.levels.find((candidate) => candidate.concurrency === level);
                if (!result) return [];
                return [
                  <tr key={`${level}-${run.id}`}>
                    <th scope="row" className="num">
                      {level}
                    </th>
                    <td>
                      <SeriesKey series={{ color, dashed }} /> {label}
                      {result.failed > 0 ? <span className="bad"> {result.failed} en échec</span> : null}
                    </td>
                    <td className="num">{formatRate(result.totalTokensPerSecond)}</td>
                    <td className="num">
                      {formatRate(result.theoreticalTokensPerSecond)} (
                      {formatPercent(result.totalTokensPerSecond / result.theoreticalTokensPerSecond)})
                    </td>
                    <td className="num">{formatRate(result.perRequestTokensPerSecond?.mean)}</td>
                    <td className="num">{formatMs(result.ttftMs?.p50)}</td>
                    <td className="num">{formatMs(result.ttftMs?.p95)}</td>
                    <td className="num">{formatMs(result.latencyMs?.p50)}</td>
                    <td className="num">{formatMs(result.latencyMs?.p95)}</td>
                  </tr>,
                ];
              }),
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
