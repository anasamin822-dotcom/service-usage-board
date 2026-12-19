import { createReadStream, existsSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';

import type {
  DashboardResponse,
  DataQuality,
  ErrorResponse,
  Insight,
  Kpi,
  ServiceSummary,
  UsageRow,
} from '../shared/types.js';
import {
  formatDate,
  formatMoney,
  formatMs,
  formatNumber,
  formatPercent,
  shiftDate,
} from '../shared/format.js';
import { buildDailySeries, dateRange, inWindow, median, summarizeByService } from './data.js';
import { findInsights, steadyStateSummary } from './insights.js';

const here = dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = resolve(here, '../client');

export const DEFAULT_DAYS = 30;
const MIN_DAYS = 1;
const MAX_DAYS = 90;

export interface DashboardQuery {
  service?: string;
  days?: string;
  q?: string;
}

export class QueryError extends Error {}

function parseDays(value: string | undefined): number {
  if (value === undefined || value === '') return DEFAULT_DAYS;
  const days = Number(value);
  if (!Number.isInteger(days) || days < MIN_DAYS || days > MAX_DAYS) {
    throw new QueryError(`days must be a whole number between ${MIN_DAYS} and ${MAX_DAYS}`);
  }
  return days;
}

/** The worst p95 on each day, so "slowest service" can be compared with its own week. */
function worstP95ByDate(rows: UsageRow[]): Map<string, { service: string; p95: number }> {
  const worst = new Map<string, { service: string; p95: number }>();
  for (const row of rows) {
    if (row.p95 === null) continue;
    const current = worst.get(row.date);
    if (!current || row.p95 > current.p95) worst.set(row.date, { service: row.service, p95: row.p95 });
  }
  return worst;
}

function relativeChange(current: number | null, baseline: number | null): number | null {
  if (current === null || baseline === null || baseline === 0) return null;
  return (current - baseline) / baseline;
}

export function buildDashboard(
  rows: UsageRow[],
  quality: DataQuality,
  query: DashboardQuery,
): DashboardResponse {
  if (rows.length === 0) throw new QueryError('No usable rows in the dataset');

  const days = parseDays(query.days);
  const q = (query.q ?? '').trim();
  const requested = (query.service ?? 'all').trim().toLowerCase();
  const allServices = [...new Set(rows.map((r) => r.service))].sort();
  if (requested !== 'all' && !allServices.includes(requested)) {
    throw new QueryError(`Unknown service "${requested}". Known: ${allServices.join(', ')}`);
  }

  const overall = dateRange(rows)!;
  const latestDay = overall.to;

  const scopeRows = requested === 'all' ? rows : rows.filter((r) => r.service === requested);
  const windowRows = inWindow(scopeRows, latestDay, days);
  const series = buildDailySeries(windowRows);
  const day = series[series.length - 1];
  const prior = series.slice(0, -1).slice(-7);

  const errorBaseline = median(prior.map((p) => p.errorRate));
  const costBaseline = prior.length > 0 ? median(prior.map((p) => p.cost).filter((c): c is number => c !== null)) : null;

  const kpis: Kpi[] = [];

  // 1. Are requests failing more than usual?
  const errorChange = relativeChange(day.errorRate, errorBaseline);
  const errorTone: Kpi['tone'] =
    day.errorRate >= 0.01 && errorChange !== null && errorChange >= 1
      ? 'bad'
      : errorChange !== null && errorChange >= 0.3
        ? 'watch'
        : 'good';
  kpis.push({
    id: 'error-rate',
    label: 'Error rate',
    value: formatPercent(day.errorRate),
    raw: day.errorRate,
    change: errorChange,
    comparison: prior.length > 0 ? `vs ${prior.length}-day median` : 'no baseline yet',
    context: `${formatNumber(day.errors)} errors in ${formatNumber(day.requests)} requests on ${formatDate(day.date)}`,
    tone: errorTone,
  });

  // 2. Where is latency worst?
  const worstByDate = worstP95ByDate(windowRows);
  const worstToday = worstByDate.get(day.date) ?? null;
  const latencyBaseline = median(
    [...worstByDate.entries()]
      .filter(([date]) => date !== day.date)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-7)
      .map(([, value]) => value.p95),
  );
  const latencyValue = worstToday?.p95 ?? day.p95;
  const latencyChange = relativeChange(latencyValue, latencyBaseline);
  const latencyTone: Kpi['tone'] =
    latencyChange !== null && latencyChange >= 0.5 ? 'bad' : latencyChange !== null && latencyChange >= 0.2 ? 'watch' : 'good';
  kpis.push({
    id: 'latency',
    label: requested === 'all' ? 'Slowest p95' : 'p95 latency',
    value: formatMs(latencyValue),
    raw: latencyValue,
    change: latencyChange,
    comparison: prior.length > 0 ? `vs ${prior.length}-day median` : 'no baseline yet',
    context:
      requested === 'all'
        ? worstToday
          ? `${worstToday.service} is the slowest of ${new Set(windowRows.filter((r) => r.date === day.date).map((r) => r.service)).size} services on ${formatDate(day.date)}`
          : 'No latency data for this day'
        : `${formatNumber(day.requests)} requests on ${formatDate(day.date)}`,
    tone: latencyTone,
  });

  // 3. What did yesterday cost?
  const costChange = relativeChange(day.cost, costBaseline);
  const spendTotal = windowRows.reduce((sum, r) => sum + (r.cost ?? 0), 0);
  kpis.push({
    id: 'spend',
    label: 'Spend',
    value: formatMoney(day.cost),
    raw: day.cost,
    change: costChange,
    comparison: prior.length > 0 ? `vs ${prior.length}-day median` : 'no baseline yet',
    context: `${formatMoney(spendTotal)} over ${days} days (${formatMoney(spendTotal / days)} a day)`,
    tone: costChange !== null && costChange >= 0.4 ? 'watch' : 'neutral',
  });

  const insights = findInsights(scopeRows, latestDay);
  const selectedInsights: Insight[] =
    insights.length > 0 ? insights : [steadyStateSummary(scopeRows, latestDay)];

  const services: ServiceSummary[] = summarizeByService(windowRows).filter((s) =>
    q === '' ? true : s.service.toLowerCase().includes(q.toLowerCase()),
  );

  return {
    generatedAt: new Date().toISOString(),
    range: {
      days,
      from: series[0]?.date ?? shiftDate(latestDay, -(days - 1)),
      to: day.date,
      latestDay,
      label: `${formatDate(series[0]?.date ?? shiftDate(latestDay, -(days - 1)))} – ${formatDate(day.date)}`,
    },
    scope: { service: requested, q },
    kpis,
    insights: selectedInsights.filter((i) => q === '' || i.service.toLowerCase().includes(q.toLowerCase())),
    series,
    services,
    dataQuality: quality,
  };
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

function serveStatic(pathname: string, res: ServerResponse): void {
  const safe = normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  let filePath = join(CLIENT_DIR, safe);
  if (!filePath.startsWith(CLIENT_DIR)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
    filePath = join(CLIENT_DIR, 'index.html');
  }
  if (!existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not built. Run npm run build.');
    return;
  }
  const ext = extname(filePath);
  const isHtml = ext === '.html';
  res.writeHead(200, {
    'Content-Type': CONTENT_TYPES[ext] ?? 'application/octet-stream',
    'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  createReadStream(filePath).pipe(res);
}

export function createHandler(rows: UsageRow[], quality: DataQuality) {
  const services = [...new Set(rows.map((r) => r.service))].sort();
  const overall = dateRange(rows)!;

  return (req: IncomingMessage, res: ServerResponse): void => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'method_not_allowed', message: 'Only GET is supported.' } satisfies ErrorResponse);
      return;
    }

    if (url.pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        rows: rows.length,
        rawRows: quality.rawRows,
        latestDay: overall.to,
        from: overall.from,
        services,
        fixes: quality.notes.length,
      });
      return;
    }

    if (url.pathname === '/api/services') {
      sendJson(res, 200, { services, latestDay: overall.to });
      return;
    }

    if (url.pathname === '/api/dashboard') {
      try {
        const body = buildDashboard(rows, quality, {
          service: url.searchParams.get('service') ?? undefined,
          days: url.searchParams.get('days') ?? undefined,
          q: url.searchParams.get('q') ?? undefined,
        });
        sendJson(res, 200, body);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Bad request';
        sendJson(res, error instanceof QueryError ? 400 : 500, {
          error: error instanceof QueryError ? 'bad_request' : 'server_error',
          message,
        } satisfies ErrorResponse);
      }
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      sendJson(res, 404, {
        error: 'not_found',
        message: `No API route for ${url.pathname}. Try /api/dashboard, /api/services or /api/health.`,
      } satisfies ErrorResponse);
      return;
    }

    serveStatic(url.pathname, res);
  };
}
