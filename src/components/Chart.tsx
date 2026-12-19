import { useState } from 'react';

import { formatDate, formatWeekday } from '../../shared/format';

export interface ChartPoint {
  date: string;
  value: number | null;
}

interface ChartProps {
  points: ChartPoint[];
  format: (value: number) => string;
  title: string;
  subtitle: string;
  accent: string;
  /** Start the y-axis at zero (honest for counts and rates) or just below the
   *  data (latency, where the interesting movement is in the top few percent). */
  zeroBased?: boolean;
  area?: boolean;
}

const W = 760;
const H = 150;
const PAD = { top: 14, right: 10, bottom: 8, left: 10 };

export function Chart({ points, format, title, subtitle, accent, zeroBased = true, area = false }: ChartProps) {
  const [hover, setHover] = useState<number | null>(null);

  const known = points.map((p) => p.value).filter((v): v is number => v !== null);
  const rawMax = known.length > 0 ? Math.max(...known) : 1;
  const rawMin = known.length > 0 ? Math.min(...known) : 0;
  const max = rawMax === rawMin ? rawMax * 1.2 || 1 : rawMax;
  const min = zeroBased ? 0 : Math.max(0, rawMin - (max - rawMin) * 0.35);

  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const step = points.length > 1 ? plotW / (points.length - 1) : 0;

  const x = (index: number) => PAD.left + (points.length > 1 ? index * step : plotW / 2);
  const y = (value: number) => PAD.top + plotH - ((value - min) / (max - min || 1)) * plotH;

  // Break the line where the source had no value instead of drawing through zero.
  const segments: string[] = [];
  let current: string[] = [];
  points.forEach((point, index) => {
    if (point.value === null) {
      if (current.length > 0) segments.push(current.join(' '));
      current = [];
      return;
    }
    current.push(`${current.length === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(point.value).toFixed(1)}`);
  });
  if (current.length > 0) segments.push(current.join(' '));

  const areaPath =
    segments.length === 1 && points.every((p) => p.value !== null)
      ? `${segments[0]} L${x(points.length - 1).toFixed(1)},${(PAD.top + plotH).toFixed(1)} L${x(0).toFixed(1)},${(PAD.top + plotH).toFixed(1)} Z`
      : null;

  const hovered = hover !== null ? points[hover] : null;
  const latest = points.length > 0 ? points[points.length - 1].value : null;
  const axisDates =
    points.length === 0
      ? []
      : [points[0].date, points[Math.floor((points.length - 1) / 2)].date, points[points.length - 1].date];

  return (
    <figure className="chart">
      <figcaption className="chart__head">
        <div>
          <h3>{title}</h3>
          <p>
            {hovered
              ? `${formatWeekday(hovered.date)} ${formatDate(hovered.date)} · ${hovered.value === null ? 'no data' : format(hovered.value)}`
              : subtitle}
          </p>
        </div>
        <span className="chart__latest" style={{ color: accent }}>
          {latest === null ? '—' : format(latest)}
        </span>
      </figcaption>

      <div className="chart__plot">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="chart__svg"
          role="img"
          aria-label={`${title}: ${subtitle}. ${latest === null ? 'No data' : `Latest value ${format(latest)}`}.`}
          preserveAspectRatio="none"
          onMouseLeave={() => setHover(null)}
        >
          {[0, 0.5, 1].map((fraction) => {
            const lineY = PAD.top + plotH * fraction;
            return (
              <line key={fraction} x1={PAD.left} x2={W - PAD.right} y1={lineY} y2={lineY} className="chart__grid" />
            );
          })}

          {area && areaPath ? <path d={areaPath} fill={accent} opacity={0.12} /> : null}

          {segments.map((segment, index) => (
            <path
              key={index}
              d={segment}
              fill="none"
              stroke={accent}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}

          {hovered && hovered.value !== null ? (
            <>
              <line x1={x(hover!)} x2={x(hover!)} y1={PAD.top} y2={PAD.top + plotH} className="chart__crosshair" />
            </>
          ) : null}

          {points.map((point, index) => (
            <rect
              key={point.date}
              x={x(index) - step / 2}
              y={0}
              width={Math.max(step, 6)}
              height={H}
              fill="transparent"
              onMouseEnter={() => setHover(index)}
            />
          ))}
        </svg>

        <span className="chart__y chart__y--top">{format(max)}</span>
        <span className="chart__y chart__y--bottom">{format(min)}</span>
      </div>

      {axisDates.length > 0 ? (
        <div className="chart__axis" aria-hidden="true">
          {axisDates.map((date, index) => (
            <span key={`${date}-${index}`}>{formatDate(date)}</span>
          ))}
        </div>
      ) : null}
    </figure>
  );
}
