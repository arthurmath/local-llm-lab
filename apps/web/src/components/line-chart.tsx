import { useState, type PointerEvent } from 'react';
import { niceTicks } from '../lib/scale.ts';
import { useWidth } from './use-size.ts';

export interface Series {
  id: string;
  label: string;
  /** Couleur CSS de l'entité représentée. */
  color: string;
  /** Trait pointillé et points creux : second essai du même moteur, ou valeur théorique. */
  dashed?: boolean;
  /** Une référence théorique n'a pas de points. */
  bare?: boolean;
  values: (number | null)[];
}

interface LineChartProps {
  title: string;
  categories: readonly string[];
  categoryLabel: string;
  series: readonly Series[];
  format: (value: number) => string;
  /** Format court pour l'axe. */
  formatTick?: (value: number) => string;
}

const HEIGHT = 190;
const MARGIN = { top: 12, right: 14, bottom: 26, left: 56 };

export function LineChart({
  title,
  categories,
  categoryLabel,
  series,
  format,
  formatTick = format,
}: LineChartProps) {
  const [ref, width] = useWidth();
  const [hovered, setHovered] = useState<number | null>(null);
  const max = Math.max(0, ...series.flatMap((s) => s.values.map((v) => v ?? 0)));
  const ticks = niceTicks(max);
  const top = ticks.at(-1) ?? 1;
  const innerWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
  const innerHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  // Niveaux 1, 4, 16, 32 régulièrement espacés : ce sont des paliers d'essai, pas une échelle continue.
  const step = categories.length > 1 ? innerWidth / (categories.length - 1) : 0;
  const x = (index: number) => MARGIN.left + (categories.length > 1 ? index * step : innerWidth / 2);
  const y = (value: number) => MARGIN.top + innerHeight * (1 - value / top);

  const track = (event: PointerEvent<SVGSVGElement>) => {
    const position = event.clientX - event.currentTarget.getBoundingClientRect().left - MARGIN.left;
    const index = step > 0 ? Math.round(position / step) : 0;
    setHovered(Math.max(0, Math.min(categories.length - 1, index)));
  };

  return (
    <figure className="chart" ref={ref}>
      <figcaption>{title}</figcaption>
      {width > 0 ? (
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={`${title}. Valeurs détaillées dans le tableau.`}
          onPointerMove={track}
          onPointerLeave={() => setHovered(null)}
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line className="grid" x1={MARGIN.left} x2={width - MARGIN.right} y1={y(tick)} y2={y(tick)} />
              <text className="tick" x={MARGIN.left - 8} y={y(tick)} dy="0.32em" textAnchor="end">
                {formatTick(tick)}
              </text>
            </g>
          ))}
          {categories.map((category, index) => (
            <text key={category} className="tick" x={x(index)} y={HEIGHT - 8} textAnchor="middle">
              {category}
            </text>
          ))}
          {hovered === null ? null : (
            <line
              className="crosshair"
              x1={x(hovered)}
              x2={x(hovered)}
              y1={MARGIN.top}
              y2={MARGIN.top + innerHeight}
            />
          )}
          {series.map((s) => {
            const points = s.values.flatMap((value, index) =>
              value === null ? [] : [{ index, value, px: x(index), py: y(value) }],
            );
            return (
              <g key={s.id} style={{ color: s.color }}>
                <polyline
                  className={s.dashed ? 'line dashed' : 'line'}
                  points={points.map((p) => `${p.px},${p.py}`).join(' ')}
                />
                {s.bare
                  ? null
                  : points.map((p) => (
                      <circle
                        key={p.index}
                        className={s.dashed ? 'point hollow' : 'point'}
                        cx={p.px}
                        cy={p.py}
                        r={hovered === p.index ? 5.5 : 4}
                      />
                    ))}
              </g>
            );
          })}
        </svg>
      ) : (
        <div style={{ height: HEIGHT }} />
      )}
      {hovered !== null && width > 0 ? (
        <div
          className="tooltip"
          style={{
            top: MARGIN.top + 24,
            ...(x(hovered) > width / 2 ? { right: width - x(hovered) + 12 } : { left: x(hovered) + 12 }),
          }}
        >
          <strong>
            {categories[hovered]} {categoryLabel}
          </strong>
          {series.map((s) => {
            const value = s.values[hovered];
            return value === null || value === undefined ? null : (
              <span key={s.id}>
                <SeriesKey series={s} /> {s.label}
                <b className="num">{format(value)}</b>
              </span>
            );
          })}
        </div>
      ) : null}
    </figure>
  );
}

export function SeriesKey({ series }: { series: Pick<Series, 'color' | 'dashed' | 'bare'> }) {
  return (
    <svg className="series-key" width="18" height="10" aria-hidden="true" style={{ color: series.color }}>
      <line className={series.dashed ? 'line dashed' : 'line'} x1="0" x2="18" y1="5" y2="5" />
      {series.bare ? null : (
        <circle className={series.dashed ? 'point hollow' : 'point'} cx="9" cy="5" r="3.5" />
      )}
    </svg>
  );
}

export function Legend({ series }: { series: readonly Series[] }) {
  return (
    <ul className="legend">
      {series.map((s) => (
        <li key={s.id}>
          <SeriesKey series={s} /> {s.label}
        </li>
      ))}
    </ul>
  );
}
