import type { EngineName, RequestTrace } from '@lab/shared';
import { useState } from 'react';
import { formatMs, formatNumber } from '../lib/format.ts';
import { niceTicks } from '../lib/scale.ts';

interface WaterfallProps {
  traces: readonly RequestTrace[];
  engine: EngineName;
}

/** Une ligne par requête : d'abord l'attente du premier token, puis la génération. */
export function Waterfall({ traces, engine }: WaterfallProps) {
  const [hovered, setHovered] = useState<number | null>(null);
  // Une requête en cours n'a pas de fin : elle s'étire jusqu'à l'instant le plus avancé connu.
  const now = Math.max(1, ...traces.map((t) => Math.max(t.endMs ?? 0, t.firstTokenMs ?? 0, t.startMs)));
  const ticks = niceTicks(now / 1000, 4);
  const span = (ticks.at(-1) ?? 1) * 1000;
  const percent = (ms: number) => `${(ms / span) * 100}%`;
  const active = hovered === null ? undefined : traces[hovered];

  return (
    <div className="waterfall">
      <ul className="legend">
        <li>
          <span className="swatch swatch-wait" /> Attente du premier token
        </li>
        <li>
          <span className={`swatch engine-${engine}`} /> Génération
        </li>
      </ul>
      <div className={traces.length > 16 ? 'waterfall-rows dense' : 'waterfall-rows'}>
        {traces.map((trace) => {
          const end = trace.endMs ?? now;
          const first = trace.firstTokenMs ?? end;
          return (
            <div
              key={trace.index}
              className="waterfall-row"
              onPointerEnter={() => setHovered(trace.index)}
              onPointerLeave={() => setHovered(null)}
            >
              <span className="waterfall-label num">{trace.index + 1}</span>
              <div className="waterfall-track">
                <span
                  className={trace.error ? 'bar bar-error' : 'bar bar-wait'}
                  style={{ left: percent(trace.startMs), width: percent(first - trace.startMs) }}
                />
                {trace.firstTokenMs === null ? null : (
                  <span
                    className={`bar engine-${engine}`}
                    style={{ left: percent(first), width: percent(Math.max(0, end - first)) }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="waterfall-axis" aria-hidden="true">
        {ticks.map((tick) => (
          <span key={tick} style={{ left: percent(tick * 1000) }}>
            {formatNumber(tick, Number.isInteger(tick) ? 0 : 1)} s
          </span>
        ))}
      </div>
      <p className="waterfall-detail" role="status">
        {active
          ? `Requête ${active.index + 1} : ${
              active.error ??
              `premier token à ${formatMs(active.firstTokenMs)}, ${active.tokens} tokens, fin à ${formatMs(active.endMs)}`
            }`
          : 'Survole une ligne pour lire ses temps.'}
      </p>
    </div>
  );
}
