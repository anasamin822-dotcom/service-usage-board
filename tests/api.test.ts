import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { after, before, test } from 'node:test';
import type { AddressInfo } from 'node:net';

import type { DashboardResponse, ErrorResponse } from '../shared/types.js';
import { cleanRows, loadRawRows } from '../server/data.js';
import { createHandler } from '../server/app.js';

let server: Server;
let base = '';

before(async () => {
  const { rows, quality } = cleanRows(loadRawRows());
  server = createServer(createHandler(rows, quality));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}`;
});

after(() => {
  server.close();
});

test('GET /api/dashboard returns the shape the page needs', async () => {
  const response = await fetch(`${base}/api/dashboard?days=30`);
  assert.equal(response.status, 200);

  const body = (await response.json()) as DashboardResponse;
  assert.equal(body.kpis.length, 3);
  assert.equal(body.series.length, 30);
  assert.equal(body.services.length, 8);
  assert.equal(body.range.latestDay, '2026-10-30');
  assert.ok(body.insights.length > 0);
  assert.ok(body.dataQuality.notes.length > 0);
});

test('filtering by service narrows the series but keeps the window', async () => {
  const response = await fetch(`${base}/api/dashboard?service=search&days=7`);
  const body = (await response.json()) as DashboardResponse;

  assert.equal(response.status, 200);
  assert.equal(body.scope.service, 'search');
  assert.equal(body.series.length, 7);
  assert.equal(body.services.length, 1);
  assert.equal(body.services[0].service, 'search');
});

test('an unknown service is a 400 with the valid names', async () => {
  const response = await fetch(`${base}/api/dashboard?service=nope`);
  const body = (await response.json()) as ErrorResponse;

  assert.equal(response.status, 400);
  assert.equal(body.error, 'bad_request');
  assert.match(body.message, /auth-api/);
});

test('a nonsense range is rejected instead of silently defaulting', async () => {
  const response = await fetch(`${base}/api/dashboard?days=0`);
  assert.equal(response.status, 400);

  const body = (await response.json()) as ErrorResponse;
  assert.match(body.message, /days must be/);
});

test('health reports the clean row count', async () => {
  const response = await fetch(`${base}/api/health`);
  const body = (await response.json()) as { ok: boolean; rows: number; rawRows: number; fixes: number };

  assert.equal(body.ok, true);
  assert.ok(body.rows < body.rawRows, 'cleaning should remove at least one row');
  assert.ok(body.fixes >= 3);
});

test('unknown API paths answer JSON, not the page', async () => {
  const response = await fetch(`${base}/api/nope`);
  assert.equal(response.status, 404);
  assert.match(response.headers.get('content-type') ?? '', /application\/json/);
});
