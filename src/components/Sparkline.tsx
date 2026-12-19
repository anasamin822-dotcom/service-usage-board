interface SparklineProps {
  values: number[];
  width?: number;
  height?: number;
  color?: string;
  label: string;
}

export function Sparkline({ values, width = 84, height = 22, color = 'currentColor', label }: SparklineProps) {
  if (values.length < 2) {
    return <span className="sparkline sparkline--empty" aria-label={`${label}: not enough data`} />;
  }
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * width;
      const y = height - 2 - ((value - min) / span) * (height - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg
      className="sparkline"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
    >
      <polyline points={points} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
