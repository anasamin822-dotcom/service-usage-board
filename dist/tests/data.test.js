import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDailySeries, cleanRows, inWindow, median, normalizeService, summarizeByService, weightedMean, } from '../server/data.js';
const raw = (over) => ({
    date: '2026-10-01',
    service: 'auth-api',
    region: 'ap-south-1',
    requests: 1000,
    errors: 10,
    p95_ms: 100,
    cost_usd: 10,
    ...over,
});
test('service names collapse to one canonical name', () => {
    assert.equal(normalizeService('Payments-API'), 'payments-api');
    assert.equal(normalizeService('  Search '), 'search');
    assert.equal(normalizeService('media_resize'), 'media-resize');
});
test('identical rows are collapsed and the drop is recorded', () => {
    const { rows, quality } = cleanRows([raw({}), raw({})]);
    assert.equal(rows.length, 1);
    assert.equal(quality.notes.find((note) => note.kind === 'duplicate')?.count, 1);
});
test('a row labelled with the wrong service is moved to the service missing that day', () => {
    const input = [
        raw({ date: '2026-10-01', service: 'payments-api', requests: 100_000 }),
        // Same day, "payments-api" again, but with web-gateway-sized traffic, and
        // web-gateway has no row of its own that day.
        raw({ date: '2026-10-01', service: 'Payments-API', requests: 590_000 }),
        raw({ date: '2026-10-02', service: 'payments-api', requests: 100_000 }),
        raw({ date: '2026-10-02', service: 'web-gateway', requests: 610_000 }),
        raw({ date: '2026-10-03', service: 'payments-api', requests: 100_000 }),
        raw({ date: '2026-10-03', service: 'web-gateway', requests: 600_000 }),
    ];
    const { rows, quality } = cleanRows(input);
    const day1 = rows.filter((row) => row.date === '2026-10-01');
    assert.equal(day1.length, 2);
    assert.deepEqual(day1.map((row) => row.service).sort(), ['payments-api', 'web-gateway']);
    const moved = day1.find((row) => row.service === 'web-gateway');
    assert.equal(moved.requests, 590_000);
    assert.ok(moved.flags.some((flag) => flag.includes('counted as "web-gateway"')));
    assert.equal(quality.notes.find((note) => note.kind === 'mislabelled')?.count, 1);
});
test('a stray duplicate that cannot be matched is left out of totals', () => {
    const input = [
        raw({ date: '2026-10-01', service: 'auth-api', requests: 1000 }),
        raw({ date: '2026-10-01', service: 'auth-api', requests: 99_000 }),
    ];
    const { rows } = cleanRows(input);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].requests, 1000);
});
test('a negative cost is read as a sign error, not a credit', () => {
    const { rows, quality } = cleanRows([raw({ cost_usd: -130.28 })]);
    assert.equal(rows[0].cost, 130.28);
    assert.equal(quality.notes.find((note) => note.kind === 'negative-cost')?.count, 1);
});
test('a missing p95 stays missing instead of becoming zero', () => {
    const { rows, quality } = cleanRows([raw({ p95_ms: null })]);
    assert.equal(rows[0].p95, null);
    assert.equal(quality.notes.find((note) => note.kind === 'missing-p95')?.count, 1);
    const series = buildDailySeries(rows);
    assert.equal(series[0].p95, null);
});
test('rows with junk numbers are dropped rather than charted', () => {
    const { rows, quality } = cleanRows([
        raw({ requests: 'not-a-number' }),
        raw({ date: '2026-13-45' }),
        raw({ service: '' }),
        raw({ date: '2026-10-02' }),
    ]);
    assert.equal(rows.length, 1);
    assert.equal(quality.droppedRows, 3);
});
test('daily series sums requests and skips null p95 in the weighted mean', () => {
    const { rows } = cleanRows([
        raw({ requests: 100, errors: 1, p95_ms: 100, cost_usd: 1 }),
        raw({ service: 'search', requests: 300, errors: 3, p95_ms: 200, cost_usd: 2 }),
        raw({ date: '2026-10-02', requests: 50, errors: 0, p95_ms: null, cost_usd: 1 }),
    ]);
    const series = buildDailySeries(rows);
    assert.equal(series.length, 2);
    assert.equal(series[0].requests, 400);
    assert.equal(series[0].errors, 4);
    assert.equal(series[0].errorRate, 0.01);
    assert.equal(series[0].p95, 175); // (100*100 + 200*300) / 400
    assert.equal(series[0].cost, 3);
    assert.equal(series[1].p95, null);
});
test('service summaries compare the second half of the window with the first', () => {
    const rows = Array.from({ length: 10 }, (_, index) => {
        const day = String(index + 1).padStart(2, '0');
        const errors = index < 5 ? 1 : 10; // five quiet days, then five bad ones
        return raw({ date: `2026-10-${day}`, requests: 1000, errors });
    });
    const { rows: clean } = cleanRows(rows);
    const [summary] = summarizeByService(clean);
    assert.equal(summary.requests, 10_000);
    assert.ok(Math.abs(summary.errorRate - 0.0055) < 1e-9);
    assert.equal(summary.errorRateChange, 9); // 1% -> 10% is +900%
    assert.equal(summary.errorRateSeries.length, 10);
});
test('window helpers and medians behave at the edges', () => {
    const { rows } = cleanRows([
        raw({ date: '2026-10-01' }),
        raw({ date: '2026-10-10' }),
        raw({ date: '2026-10-20' }),
    ]);
    assert.equal(inWindow(rows, '2026-10-20', 7).length, 1);
    assert.equal(inWindow(rows, '2026-10-20', 30).length, 3);
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([4, 1, 3, 2]), 2.5);
    assert.equal(median([]), null);
    assert.equal(weightedMean([{ value: null, weight: 10 }, { value: 50, weight: 2 }]), 50);
});
