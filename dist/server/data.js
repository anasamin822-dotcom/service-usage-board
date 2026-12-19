import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
/** data/ lives at the project root, two levels above dist/server. */
export const DEFAULT_DATA_PATH = resolve(here, '../../data/service-usage.json');
export function loadRawRows(path = DEFAULT_DATA_PATH) {
    const text = readFileSync(path, 'utf8');
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) {
        throw new Error(`Expected an array of rows in ${path}`);
    }
    return parsed;
}
export function normalizeService(value) {
    return String(value ?? '')
        .trim()
        .toLowerCase()
        .replace(/[\s_]+/g, '-');
}
export function toNumber(value) {
    if (value === null || value === undefined || value === '')
        return null;
    const n = typeof value === 'number' ? value : Number(String(value).trim());
    return Number.isFinite(n) ? n : null;
}
export function median(values) {
    if (values.length === 0)
        return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}
/** Request-weighted mean. Used for p95, where a quiet service should not
 *  weigh as much as a busy one. Nulls are skipped, not counted as zero. */
export function weightedMean(pairs) {
    let total = 0;
    let weight = 0;
    for (const pair of pairs) {
        if (pair.value === null || !Number.isFinite(pair.value))
            continue;
        total += pair.value * pair.weight;
        weight += pair.weight;
    }
    return weight > 0 ? total / weight : null;
}
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * Turns the raw file into rows a dashboard can trust, and records every
 * change it makes so the page can say what happened.
 *
 * The order matters: normalise names first so variants collapse, then drop
 * exact duplicates, then resolve days where a service appears twice while
 * another service is missing (a mislabelled row).
 */
export function cleanRows(raw) {
    const notes = [];
    const pushed = [];
    let dropped = 0;
    for (const r of raw) {
        const date = typeof r.date === 'string' ? r.date.trim() : '';
        if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date))) {
            dropped += 1;
            continue;
        }
        const service = normalizeService(r.service);
        const requests = toNumber(r.requests);
        const errors = toNumber(r.errors);
        if (!service || requests === null || errors === null || requests < 0 || errors < 0) {
            dropped += 1;
            continue;
        }
        const flags = [];
        let p95 = toNumber(r.p95_ms);
        if (p95 === null) {
            flags.push('p95 missing');
        }
        else if (p95 < 0) {
            p95 = null;
            flags.push('p95 negative, treated as missing');
        }
        let cost = toNumber(r.cost_usd);
        if (cost !== null && cost < 0) {
            cost = Math.abs(cost);
            flags.push('cost negative, sign flipped');
        }
        pushed.push({
            date,
            service,
            region: String(r.region ?? '').trim(),
            requests,
            errors,
            p95,
            cost,
            flags,
        });
    }
    // 1. Exact duplicates: same day, service, region and every metric.
    const seen = new Set();
    const deduped = [];
    let duplicates = 0;
    for (const row of pushed) {
        const key = [row.date, row.service, row.region, row.requests, row.errors, row.p95, row.cost].join('|');
        if (seen.has(key)) {
            duplicates += 1;
            continue;
        }
        seen.add(key);
        deduped.push(row);
    }
    if (duplicates > 0) {
        notes.push({
            kind: 'duplicate',
            count: duplicates,
            detail: 'Identical rows (same day, service, region and metrics) were collapsed into one.',
        });
    }
    // Service name variants that only differed by case or spacing.
    const variants = new Map();
    for (const r of raw) {
        const rawName = String(r.service ?? '').trim();
        const normalised = normalizeService(r.service);
        if (!rawName || !normalised || rawName === normalised)
            continue;
        if (!variants.has(normalised))
            variants.set(normalised, new Set());
        variants.get(normalised).add(rawName);
    }
    for (const [normalised, names] of variants) {
        notes.push({
            kind: 'service-name',
            count: names.size,
            detail: `${[...names].map((n) => `"${n}"`).join(', ')} counted as "${normalised}".`,
        });
    }
    // 2. A day where one service shows up twice while another is missing is a
    //    labelling error, not two records. Match the stray row to the missing
    //    service by volume, but only when it is close enough to be plausible.
    const byDate = new Map();
    for (const row of deduped) {
        if (!byDate.has(row.date))
            byDate.set(row.date, []);
        byDate.get(row.date).push(row);
    }
    const allServices = [...new Set(deduped.map((r) => r.service))].sort();
    const medianRequests = new Map();
    for (const service of allServices) {
        const values = deduped.filter((r) => r.service === service).map((r) => r.requests);
        medianRequests.set(service, median(values) ?? 0);
    }
    const clean = [];
    let relabelled = 0;
    let conflicted = 0;
    const relabelDetail = [];
    for (const [date, rows] of [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        const groups = new Map();
        for (const row of rows) {
            if (!groups.has(row.service))
                groups.set(row.service, []);
            groups.get(row.service).push(row);
        }
        const missing = allServices.filter((service) => !groups.has(service));
        const keepers = [];
        const displaced = [];
        for (const [service, list] of groups) {
            if (list.length === 1) {
                keepers.push(list[0]);
                continue;
            }
            // Keep the row that looks most like this service's own history.
            const expected = medianRequests.get(service) ?? 0;
            const sorted = [...list].sort((a, b) => Math.abs(a.requests - expected) - Math.abs(b.requests - expected));
            keepers.push(sorted[0]);
            displaced.push(...sorted.slice(1));
        }
        for (const row of displaced) {
            const originalService = row.service;
            let matched = null;
            for (const candidate of missing) {
                const expected = medianRequests.get(candidate) ?? 0;
                if (expected > 0 && Math.abs(row.requests - expected) / expected <= 0.25) {
                    matched = candidate;
                    break;
                }
            }
            if (matched) {
                missing.splice(missing.indexOf(matched), 1);
                row.service = matched;
                row.flags.push(`labelled "${originalService}" in the source, counted as "${matched}"`);
                relabelled += 1;
                relabelDetail.push(`${date}: a row labelled "${originalService}" has ${matched}'s volume`);
                keepers.push(row);
            }
            else {
                conflicted += 1;
                row.flags.push('second record for the same day and service, left out of totals');
            }
        }
        clean.push(...keepers);
    }
    if (relabelled > 0) {
        notes.push({
            kind: 'mislabelled',
            count: relabelled,
            detail: `${relabelDetail.join('; ')}. Matched by volume to the service missing that day.`,
        });
    }
    if (conflicted > 0) {
        notes.push({
            kind: 'conflict',
            count: conflicted,
            detail: 'Extra record for a day that already had one; dropped so totals are not double counted.',
        });
    }
    const missingP95 = clean.filter((r) => r.p95 === null).length;
    if (missingP95 > 0) {
        notes.push({
            kind: 'missing-p95',
            count: missingP95,
            detail: 'Rows without a p95 value are left out of latency averages instead of counting as 0 ms.',
        });
    }
    const negativeCost = clean.filter((r) => r.flags.some((f) => f.includes('sign flipped'))).length;
    if (negativeCost > 0) {
        notes.push({
            kind: 'negative-cost',
            count: negativeCost,
            detail: 'A negative cost is read as a sign error and taken as positive, so daily spend stays additive.',
        });
    }
    clean.sort((a, b) => a.date.localeCompare(b.date) || a.service.localeCompare(b.service));
    const quality = {
        rawRows: raw.length,
        cleanRows: clean.length,
        droppedRows: dropped + conflicted,
        notes,
    };
    return { rows: clean, quality };
}
export function dateRange(rows) {
    if (rows.length === 0)
        return null;
    const dates = rows.map((r) => r.date).sort();
    return { from: dates[0], to: dates[dates.length - 1] };
}
/** Inclusive window ending on `to`, `days` calendar days long. */
export function inWindow(rows, to, days) {
    const end = Date.parse(`${to}T00:00:00Z`);
    const start = end - (days - 1) * 86_400_000;
    return rows.filter((r) => {
        const t = Date.parse(`${r.date}T00:00:00Z`);
        return t >= start && t <= end;
    });
}
export function buildDailySeries(rows) {
    const byDate = new Map();
    for (const row of rows) {
        if (!byDate.has(row.date))
            byDate.set(row.date, []);
        byDate.get(row.date).push(row);
    }
    return [...byDate.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, dayRows]) => {
        const requests = dayRows.reduce((sum, r) => sum + r.requests, 0);
        const errors = dayRows.reduce((sum, r) => sum + r.errors, 0);
        const costs = dayRows.map((r) => r.cost).filter((c) => c !== null);
        const latencies = dayRows.map((r) => r.p95).filter((v) => v !== null);
        return {
            date,
            requests,
            errors,
            errorRate: requests > 0 ? errors / requests : 0,
            p95: weightedMean(dayRows.map((r) => ({ value: r.p95, weight: r.requests }))),
            worstP95: latencies.length > 0 ? Math.max(...latencies) : null,
            cost: costs.length > 0 ? costs.reduce((sum, c) => sum + c, 0) : null,
            services: dayRows.length,
        };
    });
}
export function summarizeByService(rows) {
    const byService = new Map();
    for (const row of rows) {
        if (!byService.has(row.service))
            byService.set(row.service, []);
        byService.get(row.service).push(row);
    }
    const summaries = [];
    for (const [service, serviceRows] of byService) {
        const sorted = [...serviceRows].sort((a, b) => a.date.localeCompare(b.date));
        const requests = sorted.reduce((sum, r) => sum + r.requests, 0);
        const errors = sorted.reduce((sum, r) => sum + r.errors, 0);
        const costs = sorted.map((r) => r.cost).filter((c) => c !== null);
        const regions = new Map();
        for (const row of sorted)
            regions.set(row.region, (regions.get(row.region) ?? 0) + row.requests);
        const region = [...regions.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
        // Second half of the window against the first half.
        const half = Math.floor(sorted.length / 2);
        const first = sorted.slice(0, half);
        const second = sorted.slice(half);
        const rateOf = (list) => {
            const req = list.reduce((sum, r) => sum + r.requests, 0);
            const err = list.reduce((sum, r) => sum + r.errors, 0);
            return req > 0 ? err / req : 0;
        };
        const firstRate = rateOf(first);
        const secondRate = rateOf(second);
        const errorRateChange = half > 0 && firstRate > 0 ? (secondRate - firstRate) / firstRate : null;
        summaries.push({
            service,
            region,
            requests,
            errors,
            errorRate: requests > 0 ? errors / requests : 0,
            p95: weightedMean(sorted.map((r) => ({ value: r.p95, weight: r.requests }))),
            cost: costs.length > 0 ? costs.reduce((sum, c) => sum + c, 0) : null,
            days: sorted.length,
            errorRateChange,
            errorRateSeries: sorted.map((r) => (r.requests > 0 ? r.errors / r.requests : 0)),
        });
    }
    return summaries.sort((a, b) => b.requests - a.requests);
}
