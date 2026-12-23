import { ENGINE_LABELS } from '@lab/shared';
import { Cpu, MonitorDot, ScrollText, Server, Square, UserRound } from 'lucide-react';
import { useRef, useState } from 'react';
import { postJson } from '../lib/api.ts';
import { formatMs, formatNumber, formatPercent } from '../lib/format.ts';
import { useLab } from '../lib/lab-context.tsx';
import { findBuild } from '../lib/preferences.ts';

const PHASES = {
  idle: 'aucun modèle chargé',
  starting: 'chargement…',
  ready: 'prêt',
  stopping: 'arrêt…',
  failed: 'en échec',
} as const;

/** L'architecture de l'app, en direct : Utilisateur, Application, moteur, GPU. */
export function Pipeline() {
  const { live, offline, catalog, build } = useLab();
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);

  const status = live?.engine;
  const loaded = status?.buildId ? findBuild(catalog, status.buildId) : null;
  const engine = loaded?.build.engine ?? build.engine;
  const running = live?.live?.running ?? 0;
  const waiting = live?.live?.waiting ?? 0;
  const busy = !offline && running > 0;
  const phase = status?.phase ?? 'idle';
  const gpuMemory = live?.system.gpuMemoryBytes ?? null;
  const memoryRatio = gpuMemory === null ? null : gpuMemory / catalog.hardware.gpuBudgetBytes;

  const stopEngine = async () => {
    setError(null);
    try {
      await postJson('/api/engine/stop', {});
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <section className={busy ? 'pipeline busy' : 'pipeline'} aria-label="Architecture en direct">
      <div className="node">
        <UserRound aria-hidden="true" />
        <div>
          <strong>Utilisateur</strong>
          <span>{running + waiting > 0 ? `${running + waiting} en cours` : 'au repos'}</span>
        </div>
      </div>
      <span className="wire" aria-hidden="true" />
      <div className="node">
        <MonitorDot aria-hidden="true" />
        <div>
          <strong>Application</strong>
          <span className={offline ? 'bad' : undefined}>{offline ? 'serveur injoignable' : 'connectée'}</span>
        </div>
      </div>
      <span className="wire" aria-hidden="true" />
      <div className={`node node-engine edge-${engine}`}>
        <Server aria-hidden="true" />
        <div>
          <strong>{ENGINE_LABELS[engine]}</strong>
          <span className={phase === 'failed' ? 'bad' : undefined}>
            {phase === 'ready' && loaded
              ? `${loaded.model.name}${waiting > 0 ? `, ${waiting} en file` : ''}`
              : PHASES[phase]}
          </span>
        </div>
        <div className="node-actions">
          <button
            type="button"
            className="icon-button"
            title="Journal du moteur"
            aria-label="Journal du moteur"
            onClick={() => dialog.current?.showModal()}
          >
            <ScrollText aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-button"
            title="Arrêter le moteur et libérer la mémoire"
            aria-label="Arrêter le moteur"
            disabled={phase !== 'ready' && phase !== 'starting'}
            onClick={() => void stopEngine()}
          >
            <Square aria-hidden="true" />
          </button>
        </div>
      </div>
      <span className="wire" aria-hidden="true" />
      <div className="node node-gpu">
        <Cpu aria-hidden="true" />
        <div>
          <strong>GPU {formatPercent(live?.system.gpuUtilization)}</strong>
          <span title="Mémoire GPU utilisée, sur ce que macOS lui accorde">
            VRAM {formatNumber(gpuMemory === null ? null : gpuMemory / 1e9, 1)} /{' '}
            {formatNumber(catalog.hardware.gpuBudgetBytes / 1e9)} Go
          </span>
          <span className="meter" aria-hidden="true">
            <span style={{ width: `${Math.min(1, memoryRatio ?? 0) * 100}%` }} />
          </span>
        </div>
      </div>

      <dialog ref={dialog} className="log-dialog" aria-label="Journal du moteur">
        <header>
          <h2>Journal du moteur</h2>
          <form method="dialog">
            <button type="submit" className="button">
              Fermer
            </button>
          </form>
        </header>
        <dl className="log-facts">
          <div>
            <dt>Chargement</dt>
            <dd className="num">{formatMs(status?.loadMs)}</dd>
          </div>
          <div>
            <dt>KV cache réservé</dt>
            <dd className="num">{formatNumber(live?.live?.kvCacheTokens)} tokens</dd>
          </div>
          <div>
            <dt>KV cache utilisé</dt>
            <dd className="num">{formatPercent(live?.live?.kvCacheUsage, 1)}</dd>
          </div>
          <div>
            <dt>Préfixes retrouvés</dt>
            <dd className="num">{formatPercent(live?.live?.prefixCacheHitRate)}</dd>
          </div>
        </dl>
        {status?.message ? <p className="error-note">{status.message}</p> : null}
        <pre>
          {live?.logs.length
            ? live.logs.join('\n')
            : 'Rien pour le moment. Envoie un message pour charger un modèle.'}
        </pre>
      </dialog>
      {error ? (
        <p className="error-note" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
