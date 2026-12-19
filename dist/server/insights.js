import { formatDate, formatMs, formatPercent, shiftDate } from '../shared/format.js';
import { inWindow, median, weightedMean } from './data.js';
/** A seven-day window ending on `end` (inclusive) compared with the 14 days before it. */
export function splitWindows(rows, end) {
    const recent = inWindow(rows, end, 7);
    const baselineEnd = shiftDate(end, -7);
    const baseline = inWindow(rows, baselineEnd, 14);
    return { recent, baseline };
}
function rate(rows) {
    const requests = rows.reduce((sum, r) => sum + r.requests, 0);
    if (requests === 0)
        return null;
    return rows.reduce((sum, r) => sum + r.errors, 0) / requests;
}
function latency(rows) {
    return weightedMean(rows.map((r) => ({ value: r.p95, weight: r.requests })));
}
/** The first day of the current run of elevated days, so the page can say
 *  when a slide started rather than only that it is happening. Walks back
 *  from the latest day and stops at the last day that looked normal. */
function onset(rows, latestDay, baselineRate) {
    if (baselineRate <= 0)
        return null;
    const byDate = new Map();
    for (const row of inWindow(rows, latestDay, 21)) {
        const entry = byDate.get(row.date) ?? { requests: 0, errors: 0 };
        entry.requests += row.requests;
        entry.errors += row.errors;
        byDate.set(row.date, entry);
    }
    const days = [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b));
    let firstElevated = null;
    for (let i = days.length - 1; i >= 0; i -= 1) {
        const [date, totals] = days[i];
        const dayRate = totals.requests > 0 ? totals.errors / totals.requests : 0;
        if (dayRate <= baselineRate * 1.5)
            break;
        firstElevated = date;
    }
    return firstElevated;
}
/**
 * What the page should say out loud. Looks at the last seven days of every
 * service against the two weeks before, and only speaks up when something
 * moved far enough to be worth a morning's attention.
 */
export function findInsights(rows, latestDay) {
    const services = [...new Set(rows.map((r) => r.service))].sort();
    const insights = [];
    for (const service of services) {
        const serviceRows = rows.filter((r) => r.service === service);
        const { recent, baseline } = splitWindows(serviceRows, latestDay);
        if (recent.length === 0 || baseline.length === 0)
            continue;
        const recentRate = rate(recent);
        const baselineRate = rate(baseline);
        const recentLatency = latency(recent);
        const baselineLatency = latency(baseline);
        const rateRatio = recentRate !== null && baselineRate !== null && baselineRate > 0 ? recentRate / baselineRate : null;
        const latencyRatio = recentLatency !== null && baselineLatency !== null && baselineLatency > 0
            ? recentLatency / baselineLatency
            : null;
        const failuresGettingWorse = rateRatio !== null && rateRatio >= 2 && (recentRate ?? 0) >= 0.01;
        const latencyGettingWorse = latencyRatio !== null && latencyRatio >= 1.4 && (recentLatency ?? 0) >= 200;
        if (failuresGettingWorse) {
            const start = onset(serviceRows, latestDay, baselineRate ?? 0);
            const parts = [];
            if (latencyRatio !== null && latencyRatio >= 1.2) {
                parts.push(`p95 latency is ${formatMs(recentLatency)}, ${latencyRatio.toFixed(1)}x the two weeks before.`);
            }
            if (start)
                parts.push(`The jump starts on ${formatDate(start)}.`);
            insights.push({
                service,
                level: 'warn',
                headline: `${service}: ${formatPercent(recentRate)} of requests failed this week, ${rateRatio.toFixed(1)}x the ${formatPercent(baselineRate)} baseline.`,
                detail: parts.join(' ') || 'Error rate roughly doubled in the last seven days.',
                severity: rateRatio,
            });
            continue;
        }
        if (latencyGettingWorse) {
            insights.push({
                service,
                level: 'warn',
                headline: `${service} got slower: p95 ${formatMs(recentLatency)}, up from ${formatMs(baselineLatency)}.`,
                detail: 'Errors are steady, so this is latency rather than failures. Worth checking before it turns into timeouts.',
                severity: latencyRatio,
            });
        }
    }
    return insights.sort((a, b) => b.severity - a.severity).slice(0, 2);
}
/** The calm version, used when nothing crosses the threshold. */
export function steadyStateSummary(rows, latestDay) {
    const { recent, baseline } = splitWindows(rows, latestDay);
    const recentRate = rate(recent);
    const baselineRate = rate(baseline);
    const recentLatency = latency(recent);
    const baselineLatency = latency(baseline);
    const latencyMedian = median(recent.map((r) => r.p95 ?? 0).filter((v) => v > 0));
    return {
        service: 'all',
        level: 'info',
        headline: 'Nothing crossed the alert line in the last seven days.',
        detail: `Error rate is ${formatPercent(recentRate)} against a ${formatPercent(baselineRate)} baseline, p95 ${formatMs(recentLatency)} against ${formatMs(baselineLatency)}, median service p95 ${formatMs(latencyMedian)}.`,
        severity: 0,
    };
}
