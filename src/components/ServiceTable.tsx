import type { ServiceSummary } from '../../shared/types';
import { formatMoney, formatMs, formatNumber, formatPercent } from '../../shared/format';
import { Sparkline } from './Sparkline';

interface ServiceTableProps {
  services: ServiceSummary[];
  selected: string;
  onSelect: (service: string) => void;
  onClearSearch: () => void;
  query: string;
  days: number;
}

function statusOf(service: ServiceSummary): { label: string; tone: 'bad' | 'watch' | 'good' } {
  const change = service.errorRateChange ?? 0;
  if (service.errorRate >= 0.01 && change >= 1) return { label: 'getting worse', tone: 'bad' };
  if (service.errorRate >= 0.01 || change >= 0.5) return { label: 'watch', tone: 'watch' };
  return { label: 'steady', tone: 'good' };
}

export function ServiceTable({ services, selected, onSelect, onClearSearch, query, days }: ServiceTableProps) {
  if (services.length === 0) {
    return (
      <div className="empty">
        <p className="empty__title">No service matches “{query}”.</p>
        <p className="empty__body">Search runs over the {days}-day window that is on screen.</p>
        <button type="button" className="button" onClick={onClearSearch}>
          Clear search
        </button>
      </div>
    );
  }

  return (
    <>
      <table className="table">
        <caption className="visually-hidden">
          Per-service totals for the selected window. Select a service to filter the page.
        </caption>
        <thead>
          <tr>
            <th scope="col">Service</th>
            <th scope="col" className="num">Requests</th>
            <th scope="col" className="num">Errors</th>
            <th scope="col" className="num">Error rate</th>
            <th scope="col" className="num">p95</th>
            <th scope="col" className="num">Spend</th>
            <th scope="col" className="spark">Error rate over the window</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {services.map((service) => {
            const status = statusOf(service);
            const isSelected = selected === service.service;
            return (
              <tr key={service.service} className={isSelected ? 'is-selected' : undefined}>
                <th scope="row">
                  <button
                    type="button"
                    className="link-button"
                    aria-pressed={isSelected}
                    onClick={() => onSelect(isSelected ? 'all' : service.service)}
                  >
                    {service.service}
                  </button>
                  <span className="table__region">{service.region}</span>
                </th>
                <td className="num">{formatNumber(service.requests)}</td>
                <td className="num">{formatNumber(service.errors)}</td>
                <td className="num">{formatPercent(service.errorRate)}</td>
                <td className="num">{formatMs(service.p95)}</td>
                <td className="num">{formatMoney(service.cost)}</td>
                <td className="spark">
                  <Sparkline
                    values={service.errorRateSeries}
                    color={status.tone === 'bad' ? 'var(--bad)' : 'var(--accent)'}
                    label={`${service.service} error rate, ${service.days} days`}
                  />
                </td>
                <td>
                  <span className={`pill pill--${status.tone}`}>{status.label}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <ul className="cards">
        {services.map((service) => {
          const status = statusOf(service);
          const isSelected = selected === service.service;
          return (
            <li key={service.service} className={`card ${isSelected ? 'is-selected' : ''}`}>
              <div className="card__head">
                <button type="button" className="link-button" aria-pressed={isSelected} onClick={() => onSelect(isSelected ? 'all' : service.service)}>
                  {service.service}
                </button>
                <span className={`pill pill--${status.tone}`}>{status.label}</span>
              </div>
              <dl className="card__grid">
                <div><dt>Requests</dt><dd>{formatNumber(service.requests)}</dd></div>
                <div><dt>Errors</dt><dd>{formatNumber(service.errors)}</dd></div>
                <div><dt>Error rate</dt><dd>{formatPercent(service.errorRate)}</dd></div>
                <div><dt>p95</dt><dd>{formatMs(service.p95)}</dd></div>
                <div><dt>Spend</dt><dd>{formatMoney(service.cost)}</dd></div>
              </dl>
            </li>
          );
        })}
      </ul>
    </>
  );
}
