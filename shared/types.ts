// Types shared by the API and the page.

/** One raw record as it arrives in service-usage.json. Values are `unknown`
 *  because the file is not trustworthy: types drift between rows. */
export interface RawRow {
  date?: unknown;
  service?: unknown;
  region?: unknown;
  requests?: unknown;
  errors?: unknown;
  p95_ms?: unknown;
  cost_usd?: unknown;
}

/** A row after cleaning. Numbers are real numbers or null, never strings. */
export interface UsageRow {
  date: string; // YYYY-MM-DD
  service: string; // normalised, lower-case, e.g. "payments-api"
  region: string;
  requests: number;
  errors: number;
  p95: number | null; // null when the source had no usable value
  cost: number | null; // USD, null when the source had no usable value
  /** Human-readable notes about what was changed in this row. */
  flags: string[];
}

export interface CleaningNote {
  kind: string;
  count: number;
  detail: string;
}

export interface DataQuality {
  rawRows: number;
  cleanRows: number;
  droppedRows: number;
  notes: CleaningNote[];
}

export interface DailyPoint {
  date: string;
  requests: number;
  errors: number;
  errorRate: number; // 0..1
  p95: number | null; // request-weighted mean of the day's service p95s
  worstP95: number | null; // the slowest service that day
  cost: number | null;
  services: number;
}

export interface ServiceSummary {
  service: string;
  region: string;
  requests: number;
  errors: number;
  errorRate: number;
  p95: number | null;
  cost: number | null;
  days: number;
  /** Change in error rate, second half of the window vs the first half.
   *  null when the window is too short or the baseline had no errors. */
  errorRateChange: number | null;
  /** Daily error rates, oldest first, for the sparkline. */
  errorRateSeries: number[];
}

export interface Kpi {
  id: 'error-rate' | 'latency' | 'spend';
  label: string;
  value: string;
  /** Raw value, so the client can sort or restyle without parsing strings. */
  raw: number | null;
  change: number | null; // relative change vs the trailing baseline, 0.12 = +12%
  comparison: string; // "vs 7-day median" and friends
  context: string; // one line of supporting detail
  tone: 'good' | 'watch' | 'bad' | 'neutral';
}

export interface Insight {
  service: string;
  level: 'warn' | 'info';
  headline: string;
  detail: string;
  /** How much worse than baseline, used to order insights. */
  severity: number;
}

export interface DashboardResponse {
  generatedAt: string;
  range: {
    days: number;
    from: string;
    to: string;
    latestDay: string;
    label: string;
  };
  scope: {
    service: string; // "all" or a service name
    q: string;
  };
  kpis: Kpi[];
  insights: Insight[];
  series: DailyPoint[];
  services: ServiceSummary[];
  dataQuality: DataQuality;
}

export interface ErrorResponse {
  error: string;
  message: string;
}
