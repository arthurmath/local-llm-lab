import { kvBytesPerToken, sameEngineSettings } from '@lab/shared';
import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Answer } from '../components/answer.tsx';
import { Composer } from '../components/composer.tsx';
import { Switch } from '../components/controls.tsx';
import { EngineMark } from '../components/engine-mark.tsx';
import { LaunchSettings } from '../components/launch-settings.tsx';
import { Metrics } from '../components/metrics.tsx';
import { ModelPicker } from '../components/model-picker.tsx';
import { PromptTokens } from '../components/prompt-tokens.tsx';
import { SamplingSettings, THINKING_LABELS } from '../components/sampling-settings.tsx';
import { historyOf, type Turn } from '../lib/conversation.ts';
import { formatBytes, formatNumber } from '../lib/format.ts';
import { isRunning, NEW_GENERATION, runGeneration } from '../lib/generation.ts';
import { useLab } from '../lib/lab-context.tsx';
import { defaultSampling, defaultSettings } from '../lib/preferences.ts';

const SUGGESTIONS = [
  'Explique le KV cache en cinq phrases.',
  'Écris une fonction TypeScript qui calcule un p95.',
];
/** Assez de candidats pour lire l'hésitation du modèle, sans alourdir le flux. */
const TOP_LOGPROBS = 6;

export function ChatPage() {
  const lab = useLab();
  const { model, build, preferences } = lab;
  const settings = lab.settingsOf(build);
  const sampling = lab.samplingOf(model);
  const thinking = model.thinkingLevels.includes(preferences.thinking) ? preferences.thinking : 'off';
  const [turns, setTurns] = useState<Turn[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const thread = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const last = turns.at(-1);
  const running = last !== undefined && isRunning(last.generation);

  useEffect(() => {
    // On suit la réponse tant que l'utilisateur n'est pas remonté lire plus haut.
    if (pinned.current) thread.current?.scrollTo({ top: thread.current.scrollHeight });
  }, [turns]);
  useEffect(() => () => abort.current?.abort(), []);

  const send = (text: string, images: string[]) => {
    const id = crypto.randomUUID();
    const controller = new AbortController();
    abort.current = controller;
    pinned.current = true;
    const messages = historyOf(turns, { text, images }, build.vision);
    setTurns([
      ...turns,
      {
        id,
        text,
        images,
        modelName: model.name,
        engine: build.engine,
        temperature: sampling.temperature,
        thinking,
        generation: NEW_GENERATION,
      },
    ]);
    void runGeneration(
      {
        buildId: build.id,
        settings,
        sampling,
        thinking,
        systemPrompt: preferences.systemPrompt,
        topLogprobs: TOP_LOGPROBS,
        messages,
      },
      controller.signal,
      (generation) =>
        setTurns((previous) => previous.map((turn) => (turn.id === id ? { ...turn, generation } : turn))),
    );
  };

  const engine = lab.live?.engine;
  const inMemory =
    engine?.phase === 'ready' &&
    engine.buildId === build.id &&
    engine.settings !== null &&
    sameEngineSettings(engine.settings, settings);
  const context = last?.generation.metrics;
  const contextTokens = context ? context.promptTokens + context.outputTokens : 0;

  return (
    <div className="chat">
      <div className="chat-main">
        <div
          className="thread"
          ref={thread}
          onScroll={(event) => {
            const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
            pinned.current = scrollHeight - scrollTop - clientHeight < 80;
          }}
        >
          {turns.length === 0 ? (
            <div className="thread-empty">
              <h1>Chat avec un modèle local</h1>
              <p>
                Le débit, TTFT et latence sont affichés après chaque message. Change un réglage, renvoie la
                question, regarde ce qui bouge.
              </p>
              <ul>
                {SUGGESTIONS.map((suggestion) => (
                  <li key={suggestion}>
                    <button type="button" className="button" onClick={() => send(suggestion, [])}>
                      {suggestion}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            turns.map((turn) => (
              <article key={turn.id} className="turn">
                <div className="question">
                  {turn.images.map((image, index) => (
                    <img key={index} src={image} alt={`Image envoyée ${index + 1}`} />
                  ))}
                  <p>{turn.text}</p>
                </div>
                <p className="turn-meta">
                  <EngineMark engine={turn.engine} />
                  <span>{turn.modelName}</span>
                  <span>température {formatNumber(turn.temperature, 2)}</span>
                  {turn.thinking === 'off' ? null : (
                    <span>réflexion {THINKING_LABELS[turn.thinking].toLowerCase()}</span>
                  )}
                </p>
                <Answer
                  generation={turn.generation}
                  showProbabilities={preferences.showProbabilities}
                  footer={
                    turn.generation.metrics ? (
                      <Metrics metrics={turn.generation.metrics} session={turn.generation.session} />
                    ) : null
                  }
                />
              </article>
            ))
          )}
        </div>
        <div className="chat-dock">
          <Composer
            running={running}
            imagesBlocked={
              build.vision
                ? null
                : `${model.name} ne lit pas les images sur ce moteur. Prends Qwen 3.5, ou Ministral sur Ollama.`
            }
            onSend={send}
            onStop={() => abort.current?.abort()}
          />
          <div className="dock-meta">
            <span className="num">
              {formatNumber(contextTokens)} / {formatNumber(settings.contextTokens)} tokens de contexte
              {contextTokens > 0
                ? `, ${formatBytes(contextTokens * kvBytesPerToken(model.architecture, build.engine === 'ollama' ? settings.kvCacheType : 'f16'))} de KV cache`
                : ''}
            </span>
            <button
              type="button"
              className="link-button"
              disabled={turns.length === 0}
              onClick={() => {
                abort.current?.abort();
                setTurns([]);
              }}
            >
              <RotateCcw aria-hidden="true" /> Nouvelle conversation
            </button>
            <button
              type="button"
              className="link-button panel-toggle"
              aria-expanded={panelOpen}
              onClick={() => setPanelOpen(!panelOpen)}
            >
              <SlidersHorizontal aria-hidden="true" /> Réglages
            </button>
          </div>
        </div>
      </div>

      <aside className={panelOpen ? 'panel open' : 'panel'} aria-label="Réglages">
        <section>
          <ModelPicker model={model} build={build} onChange={(next) => lab.update({ buildId: next.id })} />
          <p className="hint" role="status">
            {inMemory
              ? 'En mémoire, prêt à répondre.'
              : 'Sera chargé au prochain message, en 5 à 20 secondes.'}
          </p>
        </section>
        <section>
          <h2>Génération</h2>
          <p className="hint">Pris en compte dès le prochain message.</p>
          <SamplingSettings
            model={model}
            sampling={sampling}
            thinking={thinking}
            onSampling={(change) => lab.setSampling(model, change)}
            onThinking={(level) => lab.update({ thinking: level })}
          />
          <Switch
            label="Montrer les distributions"
            checked={preferences.showProbabilities}
            onChange={(showProbabilities) => lab.update({ showProbabilities })}
            hint="Surligne les tokens sur lesquels le modèle a hésité."
          />
          <button
            type="button"
            className="link-button"
            onClick={() => lab.setSampling(model, defaultSampling(model))}
          >
            <RotateCcw aria-hidden="true" /> Valeurs conseillées par {model.publisher}
          </button>
        </section>
        <section>
          <h2>Prompt système</h2>
          <textarea
            rows={5}
            aria-label="Prompt système"
            value={preferences.systemPrompt}
            onChange={(event) => lab.update({ systemPrompt: event.target.value })}
          />
          <PromptTokens key={build.id} buildId={build.id} prompt={preferences.systemPrompt} />
        </section>
        <section>
          <h2>Lancement du moteur</h2>
          <p className="hint">Changer ces réglages recharge le modèle.</p>
          <LaunchSettings
            model={model}
            build={build}
            settings={settings}
            onChange={(change) => lab.setSettings(build, change)}
          />
          <button
            type="button"
            className="link-button"
            onClick={() => lab.setSettings(build, defaultSettings(build))}
          >
            <RotateCcw aria-hidden="true" /> Valeurs conseillées
          </button>
        </section>
      </aside>
    </div>
  );
}
