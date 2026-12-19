import { useCallback, useEffect, useMemo, useState } from 'react';

import type { DashboardResponse } from '../shared/types';
import { formatDateLong, formatMs, formatNumber, formatPercent } from '../shared/format';
import { fetchDashboard } from './api';
import { Chart } from './components/Chart';
import { DataQualityPanel } from './components/DataQuality';
import { KpiCard } from './components/KpiCard';
import { ServiceTable } from './components/ServiceTable';

const RANGES = [7, 14, 30];

type LoadState =
  | { status: 'loading'; data: DashboardResponse | null; error: null }
  | { status: 'ready'; data: DashboardResponse; error: null }
  | { status: 'error'; data: DashboardResponse | null; error: string };

function readUrlState(): { service: string; days: number } {
  const params = new URLSearchParams(window.location.search);
  const requestedDays = Number(params.get('days'));
  return {
    service: params.get('service') ?? 'all',
    days: RANGES.includes(requestedDays) ? requestedDays : 30,
  };
}

export function App() {
  const [initial] = useState(readUrlState);
  const [service, setService] = useState(initial.service);
  const [days, setDays] = useState(initial.days);
  const [query, setQuery] = useState('');
  const [allServices, setAllServices] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LoadState>({ status: 'loading', data: null, error: null });

  useEffect(() => {
    fetch('/api/services')
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error('services unavailable'))))
      .then((body: { services: string[] }) => setAllServices(body.services))
      .catch(() => setAllServices([]));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setState((previous) => ({ status: 'loading', data: previous.data, error: null }));

    fetchDashboard({ service, days }, controller.signal)
      .then((data) => setState({ status: 'ready', data, error: null }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState((previous) => ({
          status: 'error',
          data: previous.data,
          error: error instanceof Error ? error.message : 'Something went wrong',
        }));
      });

    return () => controller.abort();
  }, [service, days, attempt]);

  // Keep the filter in the address bar so a view can be sent to someone else.
  useEffect(() => {
    const params = new URLSearchParams();
    if (service !== 'all') params.set('service', service);
    if (days !== 30) params.set('days', String(days));
    const query = params.toString();
    window.history.replaceState(null, '', query === '' ? window.location.pathname : `?${query}`);
  }, [service, days]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const data = state.data;

  const chips = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle === '' ? allServices : allServices.filter((name) => name.includes(needle));
  }, [allServices, query]);

  if (!data) {
    return (
      <div className="shell">
        <Header latestDay={null} serviceCount={0} busy />
        {state.status === 'error' ? (
          <div className="panel panel--error">
            <h2>Could not load the dashboard</h2>
            <p>{state.error}</p>
            <button type="button" className="button" onClick={retry}>
              Try again
            </button>
          </div>
        ) : (
          <Skeleton />
        )}
      </div>
    );
  }

  const busy = state.status === 'loading';

  return (
    <div className="shell" aria-busy={busy}>
      <Header latestDay={data.range.latestDay} serviceCount={data.dataQuality.cleanRows} busy={busy} />

      <section className="controls" aria-label="Filters">
        <div className="chips" role="group" aria-label="Filter by service">
          <button
            type="button"
            className={`chip ${service === 'all' ? 'is-active' : ''}`}
            aria-pressed={service === 'all'}
            onClick={() => setService('all')}
          >
            All services
          </button>
          {chips.map((name) => (
            <button
              key={name}
              type="button"
              className={`chip ${service === name ? 'is-active' : ''}`}
              aria-pressed={service === name}
              onClick={() => setService(service === name ? 'all' : name)}
            >
              {name}
            </button>
          ))}
          {chips.length === 0 ? <span className="chips__none">No service matches “{query}”.</span> : null}
        </div>

        <div className="controls__right">
          <input
            type="search"
            className="search"
            placeholder="Search services"
            value={query}
            aria-label="Search services"
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="segmented" role="group" aria-label="Date range">
            {RANGES.map((range) => (
              <button
                key={range}
                type="button"
                className={days === range ? 'is-active' : ''}
                aria-pressed={days === range}
                onClick={() => setDays(range)}
              >
                {range}d
              </button>
            ))}
          </div>
        </div>
      </section>

      {state.status === 'error' ? (
        <div className="banner banner--error" role="alert">
          <span>{state.error}</span>
          <button type="button" className="link-button" onClick={retry}>
            Retry
          </button>
        </div>
      ) : null}

      <section className="kpis" aria-label="Key numbers">
        {data.kpis.map((kpi) => (
          <KpiCard key={kpi.id} kpi={kpi} />
        ))}
      </section>

      <section className="insights" aria-label="What changed">
        {data.insights.map((insight) => (
          <article key={`${insight.service}-${insight.headline}`} className={`insight insight--${insight.level}`}>
            <p className="insight__eyebrow">
              {insight.level === 'warn' ? 'Worth a look' : 'No alarms'}
              {insight.service !== 'all' ? <button type="button" className="link-button" onClick={() => setService(insight.service)}>{insight.service}</button> : null}
            </p>
            <h2>{insight.headline}</h2>
            <p>{insight.detail}</p>
          </article>
        ))}
      </section>

      <section className="panel" aria-label="Trends">
        <div className="panel__head">
          <h2>Last {data.range.days} days</h2>
          <p>{data.range.label}{service === 'all' ? '' : ` · ${service}`}</p>
        </div>
        <div className="charts">
          <Chart
            points={data.series.map((point) => ({ date: point.date, value: point.requests }))}
            format={formatNumber}
            title="Requests"
            subtitle="Total handled per day"
            accent="var(--chart-1)"
            area
          />
          <Chart
            points={data.series.map((point) => ({ date: point.date, value: point.errorRate }))}
            format={(value) => formatPercent(value)}
            title="Error rate"
            subtitle="Errors as a share of requests"
            accent="var(--chart-2)"
          />
          <Chart
            points={data.series.map((point) => ({ date: point.date, value: point.worstP95 }))}
            format={formatMs}
            title="Slowest p95"
            subtitle="The worst 95th percentile across services that day"
            accent="var(--chart-3)"
            zeroBased={false}
          />
        </div>
      </section>

      <section className="panel" aria-label="Services">
        <div className="panel__head">
          <h2>Services</h2>
          <p>
            {data.services.length} in view · sorted by volume · pick one to filter the page
          </p>
        </div>
        <ServiceTable
          services={data.services}
          selected={service}
          onSelect={setService}
          onClearSearch={() => setQuery('')}
          query={query}
          days={data.range.days}
        />
      </section>

      <DataQualityPanel quality={data.dataQuality} />

      <footer className="foot">
        <span>API: /api/dashboard · /api/services · /api/health</span>
        <span>Generated {new Date(data.generatedAt).toLocaleTimeString()}</span>
      </footer>
    </div>
  );
}

function Header({ latestDay, serviceCount, busy }: { latestDay: string | null; serviceCount: number; busy: boolean }) {
  return (
    <header className="masthead">
      <div>
        <h1>Service usage</h1>
        <p className="masthead__sub">
          {latestDay ? `Through ${formatDateLong(latestDay)}` : 'Loading'} · 8 services · what changed overnight
        </p>
      </div>
      <div className="masthead__meta">
        <span className={`live ${busy ? 'is-busy' : ''}`}>{busy ? 'Refreshing' : 'Live'}</span>
        <span className="masthead__count">{serviceCount ? `${formatNumber(serviceCount)} rows` : ''}</span>
      </div>
    </header>
  );
}

function Skeleton() {
  return (
    <div className="skeleton" aria-label="Loading dashboard">
      <div className="skeleton__kpis">
        {[0, 1, 2].map((key) => (
          <div key={key} className="skeleton__card" />
        ))}
      </div>
      <div className="skeleton__panel" />
    </div>
  );
}
