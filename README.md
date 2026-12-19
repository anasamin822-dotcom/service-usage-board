# Service usage board

A morning page for an operations lead with thirty days of usage data for eight services and ten minutes to decide what to do.

```bash
npm start
```

That is the whole setup. `dist/` is committed, so a fresh clone needs no install. Open <http://localhost:8787>.

For development: `npm install`, then `npm run dev` (API on 8787, Vite on 5173 with a proxy).

## What the page answers

The first three numbers are the ones a morning decision hangs on:

| Number | The decision it supports |
| --- | --- |
| **Error rate** for the latest day, against the seven-day median | Is something broken right now, or is this normal noise? |
| **Slowest p95** and which service owns it | Where do I look first if users are complaining? |
| **Spend** for the day, plus the thirty-day run rate | Is the bill drifting away from what we expect? |

Under those, one line of written analysis: the page names the service that is getting worse and says when the slide started. On this dataset it reads:

> search: 2.7% of requests failed this week, 3.8x the 0.72% baseline. p95 latency is 1.11 s, 3.8x the two weeks before. The jump starts on 22 Oct.

That sentence is computed, not written: seven days against the fourteen before, for every service. If nothing crosses the line the page says so instead of inventing urgency.

Then three aligned charts (requests, error rate, slowest p95), a per-service table sorted by volume with sparklines, and a data quality panel.

**Filters.** Click a service chip or a service name in the table to scope the whole page to it. The range control switches between 7, 14 and 30 days. Search filters the service list. The filter lives in the URL (`/?service=search&days=7`), so a view can be pasted into chat.

## The data has rough edges, so the page says what it changed

241 raw rows become 240 usable ones. Everything below is done in `server/data.ts` and listed in the page footer with counts:

1. **A duplicate row.** 12 Oct `payments-api` appears twice, byte for byte. Collapsed to one, so daily totals are not double counted.
2. **A service name in the wrong case.** `Payments-API` on 19 Oct is normalised to `payments-api`, otherwise it becomes a ninth service with one day of history.
3. **A row with the wrong service label.** After the case fix, 19 Oct has two `payments-api` rows and no `web-gateway` row at all. The extra row carries 588k requests at 46 ms; payments normally does about 92k at 183 ms, and web-gateway normally does about 583k at 45 ms. It is web-gateway's data under the wrong name. The cleaner matches a stray row to the service missing that day when its volume is within 25% of that service's median, and flags the row. If it cannot match confidently it drops the row and says so, rather than guessing.
4. **A missing p95.** Two rows have no `p95_ms` (5 Oct `media-resize`, 15 Oct `auth-api`). They are excluded from latency averages and drawn as a gap in the chart. A missing value is never zero: a zero would read as "fast", and a gap is the honest picture.
5. **A negative cost.** 9 Oct `search` is `-130.28`. The magnitude matches a normal day's cost for that service, so it is read as a sign error and taken as positive; a real credit would need a different field to be safe to subtract.

Type drift (`cost_usd` arriving as an int on three rows) and unparseable rows are handled in the same pass. The footer of the page lists all of it, because a dashboard that silently "fixes" data is worse than one that shows it.

## The API

The page is a client of its own API; nothing is precomputed in the bundle.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/dashboard?service=all&days=30&q=` | Everything the page renders: KPIs, insights, daily series, per-service summary, data quality |
| `GET /api/services` | The service list, for the filter chips |
| `GET /api/health` | Row counts and the latest day, for a health check |

`service` accepts `all` or a service name; `days` is 1 to 90; `q` filters services by name. Unknown values return `400` with a JSON message naming the valid options rather than silently falling back to the default.

```bash
curl -s localhost:8787/api/dashboard?service=search\&days=7 | jq .kpis
```

## Decisions worth naming

- **React + TypeScript on the page, a dependency-free Node HTTP server behind it.** The API needs routing and JSON, not a framework, so `node:http` keeps `npm start` instant and the surface small. The page is React because that is what the team would maintain.
- **Charts are hand-drawn SVG** (no chart library): about 120 lines, no bundle cost, and full control over how a gap in the data is drawn.
- **"Slowest p95" rather than an average p95.** An average hides the service that is actually hurting users. The chart plots the worst service each day so it matches the KPI above it.
- **Zero-based y-axis for counts and rates, data-based for latency.** A rate chart that starts at 0.5% exaggerates every wobble.
- **`dist/` is committed** so the reviewer's first command works without a network install. `npm run build` regenerates it.
- **The dataset ships in `data/`** because "one command to run it" should not include a download.

## Tests

```bash
npm test
```

Sixteen tests with `node:test`, no test framework. They cover the parts that can be wrong quietly: name normalisation, duplicate collapse, the mislabelled row being moved rather than dropped, a stray row that cannot be matched, the sign-flipped cost, null p95 staying null through aggregation, junk rows being dropped, the daily rollup and the second-half-versus-first-half trend. Six of them hit the real HTTP handler with the real dataset and check status codes and response shape.

## Layout

```
server/
  index.ts      start the server
  app.ts        routes, query parsing, static files, dashboard assembly
  data.ts       load, clean, aggregate
  insights.ts   seven days against the fourteen before
shared/         types and formatting used by both sides
src/            React page (components, styles)
tests/          data and API tests
data/           service-usage.json, as provided
```

## What I would change with more time

**Make the page aware of what "normal" means for each service, instead of one global rule.** Right now an alert fires when the last seven days are twice the fourteen before, which works for `search` but would stay quiet on a low-traffic service where 3 errors instead of 1 is still noise, and would be noisy on a service with a weekly cycle. A per-service seasonal baseline (same weekday, same hour if the data ever has hours) would cut false alarms. It is the difference between a page that is read every morning and one that is muted after a week.

Two smaller things I left out deliberately: no auth or per-team scoping, since the brief describes a single internal page, and no persistence, because the data is a fixed snapshot. Both would be the first things to add if this were going further than a take-home.

## How this was built

The brief was read first, then the raw file was inspected by hand before any UI existed: row counts per day, per service, value ranges, type of every field. The plan came out of that, and it changed twice on evidence. The first version averaged p95 across services, which hid the problem the page exists to show; the first version of the mislabelled-row fix dropped the stray row instead of matching it to the service missing that day. Both were caught by comparing the output against the raw file, not by tests passing.

Order of work: cleaning rules and tests, then the API, then the page, then the written analysis last, once the numbers it quotes were already right.
