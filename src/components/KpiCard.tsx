import type { Kpi } from '../../shared/types';
import { formatChange } from '../../shared/format';

export function KpiCard({ kpi }: { kpi: Kpi }) {
  return (
    <article className={`kpi kpi--${kpi.tone}`}>
      <p className="kpi__label">{kpi.label}</p>
      <p className="kpi__value">{kpi.value}</p>
      <p className="kpi__change">
        <span className="kpi__delta">{formatChange(kpi.change)}</span>
        <span className="kpi__comparison">{kpi.comparison}</span>
      </p>
      <p className="kpi__context">{kpi.context}</p>
    </article>
  );
}
