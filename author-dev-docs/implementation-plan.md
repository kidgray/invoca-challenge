# Call Insights Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the real-time call insights dashboard described in the design: outcomes by marketing source, a live activity feed, volume over time and filters. The data comes from a replay of `challenge-docs/calls.csv`, and the whole app runs with `docker compose up`.

**Architecture:**
- **`api/`** is a Node.js + Express 5 TypeScript service. It loads the CSVs into in-memory SQLite and replays them on a simulated clock. It serves aggregated metrics over REST (`/api/v1`) and pushes call changes over a WebSocket (`/api/v1/ws`).
- **`web/`** is an Angular SPA, RxJS-only with no signals, served by nginx. nginx also proxies the API and the WebSocket, so the browser talks to one origin.
- **Shared code.** The two apps share types and the selection-matching function through the dependency-free `api/src/contracts/`.

**Tech Stack:** TypeScript ~6.0, Node 24 (Docker) / Node ≥ 22 (dev), Express ^5.3, ws, better-sqlite3 ^13, zod ^4, Luxon, csv-parse, pino, Vitest ^5, supertest, fast-check, Angular 22 + Angular Material 22, ngx-echarts + echarts 5+, Playwright + @axe-core/playwright, Docker Compose, nginx (unprivileged).

**Spec:** `author-dev-docs/system-design-final-draft.md` (referred to below as "design §N"). Read it before starting any task. Every task's requirements include the design sections it cites.

## Global Constraints

- **Location.** The repo root is `C:\Users\Admin\WebstormProjects\invoca-challenge`. Work on branch `build/dashboard`, never `master`.
- **Layout (design §13).** `api/` is the backend. `web/` is the frontend, and its `web/src/app/{pages,components,services}` holds the frontend code. Each component and service has its own `.ts` and `.spec.ts`. Each page folder holds `.ts`, `.html`, `.scss` and `.spec.ts`.
- **No Angular signal APIs.** Don't use `signal`, `computed`, `effect`, `toSignal`/`toObservable`, `input()`/`output()`/`model()`, `viewChild()`/`contentChild()` and the like, or `resource`/`httpResource`. Use RxJS, `BehaviorSubject`, the `async` pipe (with `@let`), `@Input()`/`@Output()` + `EventEmitter`, and `@ViewChild()`.
- **Change detection is zoneless** (the Angular default). View state reaches templates only through the `async` pipe or template event bindings. Never assign a component field inside `subscribe` and expect the view to update.
- **`api/src/contracts/` is dependency-free:** no imports from npm packages, Node built-ins or Express. `web` imports it as `@contracts/*`.
- **Replay defaults:** `REPLAY_START=2026-10-29T12:00:00Z`, `REPLAY_SPEED=60`, `PROVISIONAL_HOURS=72`, `DATA_DIR` (the CSV folder), `PORT=3000`, `LOG_LEVEL=info`.
- **Time anchors (design §3.1).**
  - `asOf` is the replay clock.
  - `dataNow` is `min(asOf, the last call's started_at)`. The last call starts at `2026-10-30T02:22:51Z`.
  - Ranges, `partial` flags and budget days use `dataNow`.
  - `provisionalFrom` is `asOf − PROVISIONAL_HOURS`.
  - Never read the wall clock for data semantics.
- **Statistics.** The low-sample threshold is **n < 30**. Use a Wilson 95% score interval with z = 1.959964. Booking rate is booked ÷ calls with a known outcome. Qualified rate is (booked + qualified_lead) ÷ calls with a known outcome. Answer rate is answered ÷ calls.
- **Real-time timings:**
  - `clock.tick` every **2 s** of real time while the replay runs;
  - server ping every **15 s**;
  - client liveness timeout **10 s**, suspended once the replay has finished;
  - reconnect backoff **1 s, 2 s, 4 s … capped at 30 s**, plus jitter;
  - chart refresh `auditTime(250)` + `switchMap`;
  - the feed keeps **100** entries;
  - search debounce **300 ms**;
  - desktop breakpoint `(min-width: 1024px)`.
- **URLs.**
  - REST prefix `/api/v1`, WebSocket `/api/v1/ws`, health check `/healthz` (internal).
  - The browser opens `http://localhost:8080`.
- **Exact copy:**
  - The button label is `RELOAD DATA SET`.
  - The tooltip reads `Outcomes can arrive up to 72 hours after a call, so recent rates tend to read low.`
  - The outcome-filter note reads `Rates include all outcomes`.
  - The low-sample label is `low sample`, and the provisional badge is `provisional`.
  - The status texts are `Replaying · as of <asOf> · 60×`, `Replaying late outcomes · calls through <dataNow>` and `Replay finished · calls through <dataNow>`.
  - The connection states are `Live`, `Reconnecting` and `Offline`.
- **Errors.** API errors use RFC 9457 `application/problem+json`: `{ type, title, status, detail?, invalidParams?: [{ name, reason }] }`.
- **No pending markers.** Code and comments carry no TODOs. Comments explain *why* and cite design sections (for example `// design §4.2 rule 4`).
- **Commits.** Use Conventional Commits, each ending with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Stage paths explicitly. Never stage `challenge-docs/*.docx`, `.env` files or `.claude/settings.local.json`.
- **README.** At the end of each phase, update `README.md` as CLAUDE.md instructs: change the relevant "decided, not yet built" items to "built", and describe only what exists.

## Review Focus

These are the inputs the design implies most likely to hurt a user. Each line names the task whose tests pin it.

1. **A selection that matches nothing** (for example, a search for `zzz`). The KPIs show `—`, never `NaN%` or `Infinity`; the table shows an empty state; the chart shows empty buckets. Pinned in Task 10 (`n = 0 → value null`), Task 15 (`—` in rate cells) and Task 16 (table empty state).
2. **Hand-edited or stale URLs** (`from=banana`, `from` after `to`, an unknown `source`, `tz=Mars/Base`). The UI drops invalid parameters and falls back to defaults instead of getting stuck, and the API rejects them with `400` problem+json. Pinned in Task 12 and Task 13.
3. **A reload while requests or a reconnect are in flight.** A response or message from an old `replayEpoch` must never repaint the screen with pre-reload data. Pinned in Task 19 and Task 20.
4. **The API down, or the WebSocket never connecting.** Every widget shows an error state with Retry, the status shows `Offline`, and nothing spins forever. Pinned in Task 20 and Task 26.
5. **A browser timezone outside the five office zones** (for example `Europe/London`). It's still used and offered in the selector, and bucketing stays correct. Pinned in Task 9 and Task 23.

---

## Phase 0: Skeleton

### Task 1: Branch, repo hygiene and the API skeleton with `/healthz`

**Files:**
- Delete: `src/index.ts`, `tsconfig.json` (root). Remove the root `build` script from `package.json`.
- Modify: `.gitignore`. Add `challenge-docs/*.docx`, `**/node_modules/`, `**/dist/`, `.env*`, `web/test-results/`, `web/playwright-report/`, `author-dev-docs/diagrams/*.tmp.mmd`.
- Create: `.dockerignore` (root). It lists `**/node_modules`, `**/dist`, `.git`, `.idea`, `challenge-docs/*.docx`, `web/test-results` and `web/playwright-report`.
- Create: `package.json` (root). Its scripts are `"test": "npm test --prefix api && npm test --prefix web"` and `"e2e": "npm run e2e --prefix web"`.
- Create: `api/package.json` with `"type": "module"`. Scripts:
  - `dev`: `tsx watch src/index.ts`
  - `build`: `tsc -p tsconfig.build.json`
  - `start`: `node dist/index.js`
  - `test`: `vitest run`
- Create: `api/tsconfig.json` (`strict`, `module`/`moduleResolution` `NodeNext`, `target` `ES2023`, `noUncheckedIndexedAccess`) and `api/tsconfig.build.json` (excludes `**/*.spec.ts` and `test/`).
- Create: `api/src/http/app.ts`, `api/src/http/app.spec.ts`.

**Interfaces:**
- Produces: `createApp(deps: AppDeps): express.Express`. In this task `AppDeps` is `{}`; later tasks add fields.

- [ ] **Step 1: Create the branch and the baseline commit.**
  1. Run `git switch -c build/dashboard`.
  2. Update `.gitignore` as listed above.
  3. Commit the design documents plus `README.md`, `CLAUDE.md`, `author-dev-docs/*.md`, `author-dev-docs/*.txt` and `.gitignore`, with message `docs: design, review, plan and README skeleton`.

  Before committing, confirm `git status` shows the `.docx` as neither staged nor untracked (it's now ignored).
- [ ] **Step 2: Install dependencies.**
  - Runtime: `express@^5.3.0 pino@^10.4.0 pino-http@^11.0.0 zod@^4.6.7 better-sqlite3@^13.0.3 ws luxon csv-parse`.
  - Dev: `typescript@~6.0.2 tsx@^4.23.15 vitest@^5.0.5 supertest@^7.3.1 fast-check @types/express@^5.0.6 @types/better-sqlite3@^9.6.0 @types/ws @types/luxon @types/supertest @types/node@^24`.
- [ ] **Step 3: Write the failing test** in `api/src/http/app.spec.ts`:

```ts
it('GET /healthz returns 200 {status:"ok"}', async () => {
  const res = await request(createApp({})).get('/healthz');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ status: 'ok' });
});
it('unknown routes return 404 problem+json', async () => {
  const res = await request(createApp({})).get('/nope');
  expect(res.status).toBe(404);
  expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
  expect(res.body).toMatchObject({ status: 404, title: 'Not Found' });
});
```

- [ ] **Step 4:** Run `npm test --prefix api`. Expected: FAIL (module not found).
- [ ] **Step 5: Implement `createApp`.** It mounts `pino-http`, `GET /healthz`, a 404 handler and an error handler. The error handler maps unknown errors to `500` problem+json, without leaking stack traces.
- [ ] **Step 6:** Run `npm test --prefix api`. Expected: PASS.
- [ ] **Step 7: Commit.** Message: `chore: api skeleton with healthz and problem+json errors`.

### Task 2: Web skeleton

**Files:**
- Create (with the generator): `web/`. Run from the repo root: `npx @angular/cli@22 new web --style=scss --ssr=false --routing --skip-git --defaults`. Then run `npx ng add @angular/material --skip-confirmation --defaults` in `web/`. If prompts still appear, choose a prebuilt M3 theme and global typography.
- Modify: `web/tsconfig.json`. Add `"paths": { "@contracts/*": ["../api/src/contracts/*"] }`.
- Create: `web/proxy.conf.json`. It proxies `/api` to `http://localhost:3000` with `"ws": true`. Wire it into `angular.json` under `serve.options.proxyConfig`.
- Create: `web/src/app/pages/dashboard/dashboard-page.{ts,html,scss,spec.ts}`.
- Modify: `web/src/app/app.routes.ts` (the route `''` loads `DashboardPage`) and `web/src/app/app.config.ts` (`provideHttpClient()`, `provideRouter(routes)`).
- Modify: `web/src/styles.scss`. Define the CSS variables `--app-content-width: 1440px`, `--app-gutter: 24px` and `--app-top-bar-height: 73px`.

**Interfaces:**
- Produces: `DashboardPage` (selector `app-dashboard-page`). Its template contains an `<h1 class="visually-hidden">Call insights dashboard</h1>`.

- [ ] **Step 1:** Confirm `web/package.json` uses Vitest (`ng test` runner `vitest`), that `app.config.ts` has no `provideZoneChangeDetection`, and that no file imports from `@angular/core`'s signal APIs. Delete any signal usage the generator created in `app.ts`.
- [ ] **Step 2: Write the failing test** `dashboard-page.spec.ts`: `it('renders the page heading')` asserts that `h1` has the text `Call insights dashboard`.
- [ ] **Step 3:** Run `npm test --prefix web -- --watch=false`. Expected: FAIL.
- [ ] **Step 4: Implement the minimal `DashboardPage`** with that template.
- [ ] **Step 5:** Run the tests again. Expected: PASS. Also run `npm run build --prefix web`. Expected: success.
- [ ] **Step 6: Commit.** Message: `chore: angular skeleton with dashboard page and api proxy`.

### Task 3: Containers

**Files:**
- Create: `api/Dockerfile`.
  - Build stage `node:24-slim`: copy the package files, then `npm ci --ignore-scripts --no-audit --no-fund`, then `npm run build`.
  - Runtime stage `node:24-slim`: `npm ci --omit=dev --ignore-scripts`, copy `dist`, `USER node`, `EXPOSE 3000`.
  - `HEALTHCHECK CMD ["node","-e","fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]`.
  - `--ignore-scripts` is required: better-sqlite3 ships a prebuilt `linux` binary that matches `node:24-slim`. Without the flag npm tries `node-gyp`, which slim images can't run.
- Create: `web/Dockerfile`, built from the **repo root** as context.
  - Build stage `node:24-slim`: copy `web/package*.json` and `npm ci --ignore-scripts`. Copy `web/` and `api/src/contracts/` (keeping the same relative layout). Run `npx ng build`.
  - Runtime stage `nginxinc/nginx-unprivileged:stable-alpine`: copy `web/dist/web/browser` to `/usr/share/nginx/html`, and `web/nginx.conf` to `/etc/nginx/conf.d/default.conf`.
- Create: `web/nginx.conf`.
  - `listen 8080`.
  - `location /api/v1/ws`: `proxy_pass http://api:3000`, `proxy_http_version 1.1`, `proxy_set_header Upgrade $http_upgrade`, `proxy_set_header Connection "upgrade"`, `proxy_read_timeout 120s`.
  - `location /api/`: `proxy_pass http://api:3000`.
  - `location /`: `try_files $uri $uri/ /index.html`.
- Create: `compose.yaml`.
  - Service `api`: `build: ./api`. Environment as in Global Constraints, with `DATA_DIR=/data`. Volume `./challenge-docs:/data:ro`. The healthcheck is inherited from the image.
  - Service `web`: build with context `.` and dockerfile `web/Dockerfile`. Ports `8080:8080`. `depends_on: { api: { condition: service_healthy } }`.

- [ ] **Step 1:** Write the three files.
- [ ] **Step 2:** Run `docker compose up -d --build`, then `docker compose ps`. Expected: `api` is `healthy` and `web` is `running`.
- [ ] **Step 3:** Run `curl -s localhost:8080/ | grep -c "<app-root"`. Expected: `1`. Also run `docker compose exec api node -e "new (require('better-sqlite3'))(':memory:')"`. Expected: no output, exit 0. Then `docker compose down`.
- [ ] **Step 4: Update the README.** Under "Running locally", add the prerequisites (Docker), `docker compose up --build`, and `http://localhost:8080`.
- [ ] **Step 5: Commit.** Message: `build: docker compose with api and nginx-served web`.

---

## Phase 1: Ingestion and data model

### Task 4: Contracts (types and the selection-matching function)

**Files:**
- Create: `api/src/contracts/domain.ts`, `api/src/contracts/selection.ts`, `api/src/contracts/selection.spec.ts`, `api/src/contracts/api.ts`, `api/src/contracts/messages.ts`.

**Interfaces (produced; later tasks use these names exactly):**

```ts
// domain.ts
export const OUTCOMES = ['booked', 'qualified_lead', 'not_qualified', 'missed', 'voicemail'] as const;
export type Outcome = (typeof OUTCOMES)[number];
export type OutcomeOrPending = Outcome | 'pending';
export const OUTCOME_FILTER_VALUES: readonly OutcomeOrPending[] = [...OUTCOMES, 'pending'];
export const CHANNELS = ['paid_search', 'social', 'display', 'organic', 'direct', 'referral'] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABELS: Record<Channel, string>; // 'Paid search', 'Social', 'Display', 'Organic', 'Direct', 'Referral'
export type ChangeKind = 'created' | 'outcome_resolved' | 'updated' | 'unchanged';
export interface CallDto {
  callId: string; startedAt: string; endedAt: string; durationSeconds: number;
  callerNumberHash: string; trackingNumber: string;
  campaignId: string | null; campaignName: string | null; channel: Channel;
  locationId: string; locationName: string;
  answered: boolean; outcome: OutcomeOrPending; revenueUsd: number | null;
  agentId: string | null; updatedAt: string;
}

// selection.ts
export type SourceKey = string; // 'paid_search' | 'paid_search/cmp_02' | 'organic/none'  (design §8)
export interface Selection { from: string; to: string; sources: SourceKey[]; outcomes: OutcomeOrPending[]; q: string }
export function parseSourceKey(key: string): { channel: Channel; campaign: string | 'none' | null } | null;
export function sourceKeyOf(call: Pick<CallDto, 'channel' | 'campaignId'>): { channel: Channel; campaign: SourceKey };
export function matchesSelection(call: CallDto, sel: Selection, opts?: { ignoreOutcome?: boolean }): boolean;
```

`api.ts` holds `ResponseMeta`, `Envelope<T>`, `RateDto`, `SourceMetrics`, `OutcomesBySourceDto`, `VolumeBucketDto`, `VolumeDto`, `ActivityEntryDto`, `ActivityPageDto` and `MetaDto`, with the shapes below. `messages.ts` holds `ClientMessage` and `ServerMessage`.

```ts
export interface ResponseMeta { asOf: string; dataNow: string; replayEpoch: number; seq: number; provisionalFrom: string; replayState: 'replaying' | 'finished' }
export interface Envelope<T> { meta: ResponseMeta; data: T }
export interface RateDto { value: number | null; n: number; ciLow: number | null; ciHigh: number | null; lowSample: boolean; provisional: boolean }
export interface SourceMetrics { key: SourceKey | 'all'; label: string; level: 'total' | 'channel' | 'campaign';
  calls: number; outcomes: Record<OutcomeOrPending, number>; answerRate: RateDto; bookingRate: RateDto; qualifiedRate: RateDto;
  revenueUsd: number; budgetPerBookingUsd: number | null; children: SourceMetrics[] }
export interface OutcomesBySourceDto { from: string; to: string; tz: string; rows: SourceMetrics[]; totals: SourceMetrics }
export interface VolumeBucketDto { start: string; end: string; calls: number; byOutcome: Record<OutcomeOrPending, number>; partial: boolean; provisional: boolean }
export interface VolumeDto { interval: 'hour' | 'day'; tz: string; from: string; to: string; buckets: VolumeBucketDto[] }
export interface ActivityEntryDto { seq: number; kind: 'new_call' | 'outcome_arrived' | 'call_updated'; at: string; call: CallDto }
export interface ActivityPageDto { entries: ActivityEntryDto[]; nextCursor: number | null }
export interface MetaDto { channels: { key: Channel; label: string }[];
  campaigns: { campaignId: string; name: string; channel: Channel; dailyBudgetUsd: number }[];
  locations: { locationId: string; name: string; timezone: string }[];
  outcomes: OutcomeOrPending[]; dataset: { firstCallAt: string; lastCallAt: string };
  dataQuality: { rowsRead: number; rowsRejected: Record<string, number> }; replay: { start: string; speed: number } }
// messages.ts
export type ClientMessage = { type: 'subscribe'; v: 1; replayEpoch: number | null; lastSeq: number | null };
type Common = { v: 1; replayEpoch: number; emittedAt: string; asOf: string; dataNow: string };
export type ServerMessage =
  | (Common & { type: 'subscribed'; resync: 'replay' | 'snapshot' })
  | (Common & { type: 'call.upserted'; seq: number; change: Exclude<ChangeKind, 'unchanged'>; call: CallDto })
  | (Common & { type: 'clock.tick' })
  | (Common & { type: 'replay.finished' })
  | (Common & { type: 'replay.reloaded' });
```

- [ ] **Step 1: Write the failing tests** in `selection.spec.ts`. Use a `call()` factory with defaults (`startedAt: '2026-10-29T15:00:00Z'`, `channel: 'paid_search'`, `campaignId: 'cmp_02'`, `campaignName: 'Search - Core Services'`, `locationName: 'Northside Office'`, `trackingNumber: '+1-555-0101'`, `callId: 'c_000123'`, `outcome: 'booked'`).

```ts
const sel = (s: Partial<Selection> = {}): Selection =>
  ({ from: '2026-10-29T00:00:00Z', to: '2026-10-30T00:00:00Z', sources: [], outcomes: [], q: '', ...s });
it('applies the half-open [from,to) range to startedAt', () => {
  expect(matchesSelection(call({ startedAt: '2026-10-29T00:00:00Z' }), sel())).toBe(true);
  expect(matchesSelection(call({ startedAt: '2026-10-30T00:00:00Z' }), sel())).toBe(false);
});
it('matches channel, channel/campaign and channel/none source keys', () => {
  expect(matchesSelection(call(), sel({ sources: ['paid_search'] }))).toBe(true);
  expect(matchesSelection(call(), sel({ sources: ['paid_search/cmp_02'] }))).toBe(true);
  expect(matchesSelection(call(), sel({ sources: ['paid_search/cmp_01'] }))).toBe(false);
  expect(matchesSelection(call({ channel: 'organic', campaignId: null, campaignName: null }), sel({ sources: ['organic/none'] }))).toBe(true);
});
it('outcome filter matches pending and can be ignored for rates', () => {
  expect(matchesSelection(call({ outcome: 'pending' }), sel({ outcomes: ['pending'] }))).toBe(true);
  expect(matchesSelection(call({ outcome: 'missed' }), sel({ outcomes: ['booked'] }))).toBe(false);
  expect(matchesSelection(call({ outcome: 'missed' }), sel({ outcomes: ['booked'] }), { ignoreOutcome: true })).toBe(true);
});
it('q matches campaign, channel label, location, tracking number and call id case-insensitively', () => {
  for (const q of ['core serv', 'PAID SEARCH', 'northside', '0101', 'C_000123']) expect(matchesSelection(call(), sel({ q }))).toBe(true);
  expect(matchesSelection(call(), sel({ q: 'zzz' }))).toBe(false);
});
it('parseSourceKey rejects unknown channels and malformed keys', () => {
  expect(parseSourceKey('paid_search/cmp_02')).toEqual({ channel: 'paid_search', campaign: 'cmp_02' });
  expect(parseSourceKey('organic/none')).toEqual({ channel: 'organic', campaign: 'none' });
  expect(parseSourceKey('tv')).toBeNull();
  expect(parseSourceKey('paid_search/a/b')).toBeNull();
});
```

- [ ] **Step 2:** Run `npm test --prefix api -- selection`. Expected: FAIL.
- [ ] **Step 3: Implement** `domain.ts`, `selection.ts`, `api.ts` and `messages.ts`. In `matchesSelection`, several sources are ORed and several outcomes are ORed; the range, sources, outcomes and `q` are ANDed together. `q` is trimmed and lower-cased, and matches as a substring of `campaignName`, `CHANNEL_LABELS[channel]`, `locationName`, `trackingNumber` or `callId`.
- [ ] **Step 4:** Run the tests. Expected: PASS. Also run `npx tsc --noEmit -p api`. Expected: 0 errors.
- [ ] **Step 5: Commit.** Message: `feat(contracts): shared types and selection matching`.

### Task 5: CSV loading and row validation

**Files:**
- Create: `api/src/ingestion/csv.ts`, `api/src/ingestion/row-schema.ts`, `api/src/ingestion/csv.spec.ts`.
- Create: `api/test/fixtures/` with `calls.basic.csv` (six rows covering every edge case in design §4.1: one plain call, a late outcome as two rows, a re-send as two rows, a call whose rows are out of order in the file, a pending call, and a no-campaign call), plus `calls.invalid.csv` (one bad timestamp, one unknown outcome, one unknown channel, one valid row), `campaigns.csv` (copied from `challenge-docs`) and `locations.csv` (copied).

**Interfaces:**
- Produces:
  - `interface CallRow { callId; startedAt; endedAt; durationSeconds; callerNumberHash; trackingNumber; campaignId: string|null; channel: Channel; locationId; answered: boolean; outcome: Outcome|null; revenueUsd: number|null; agentId: string|null; updatedAt }`
  - `interface Campaign { campaignId; name; channel: Channel; dailyBudgetUsd: number }`
  - `interface Location { locationId; name; timezone }`
  - `loadDataset(dir: string): { campaigns: Campaign[]; locations: Location[]; rows: CallRow[]; rowsRead: number; rejected: Record<string, number> }`

- [ ] **Step 1: Write the failing tests.**
  - `loadDataset(fixtures)` returns 12 campaigns and 8 locations.
  - Rows parse `answered` as a boolean, an empty `outcome` as `null`, an empty `campaign_id` as `null`, and `revenue_usd` as a number or `null`.
  - `calls.invalid.csv` yields one row, `rowsRead === 4`, and `rejected` equal to `{ invalid_timestamp: 1, invalid_outcome: 1, invalid_channel: 1 }`.
  - A row whose `marketing_channel` differs from its campaign's channel is rejected as `channel_mismatch`.
  - The real `challenge-docs` folder loads 5,411 rows with nothing rejected. Skip this test when the folder is missing.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement.** Use `csv-parse/sync` with `{ columns: true, skip_empty_lines: true }`. Each row goes through the zod schemas in `row-schema.ts`; map the first zod issue's path to the reason keys above (`invalid_<field>`). Rows are returned in file order, and sorting happens in the replay (Task 8).
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(ingestion): load and validate csv dataset`.

### Task 6: Database and repositories

**Files:**
- Create: `api/src/repositories/db.ts`, `api/src/repositories/calls-repo.ts`, `api/src/repositories/events-repo.ts`, `api/src/repositories/reference-repo.ts`, `api/src/repositories/repos.spec.ts`.

**Interfaces:**
- Produces:
  - `createDatabase(): Database`. In-memory. Creates the schema of design §12.1: tables `campaigns`, `locations`, `calls` (with `content_hash` and `last_seq`) and `call_events` (`seq INTEGER PRIMARY KEY AUTOINCREMENT`, `change TEXT NOT NULL`, `payload TEXT NOT NULL`), plus the indexes `calls(started_at)`, `calls(marketing_channel, campaign_id)` and `call_events(call_id)`.
  - `ReferenceRepo`: `insertAll(campaigns, locations)`, `campaigns()`, `locations()`, `campaignById(id)`, `locationById(id)`.
  - `CallsRepo`: `get(callId): StoredCall | undefined`, `insert(row: CallRow, hash: string, seq: number)`, `update(row: CallRow, hash: string, seq: number | null)` (a `null` seq leaves `last_seq` unchanged), `listStartedBetween(from: string, to: string): CallDto[]`, `toDto(row: CallRow): CallDto` (joins the campaign and location names; accepts a `StoredCall` or a raw event payload), `count()`.
  - `EventsRepo`: `append(row: CallRow, hash: string, change: ChangeKind): number` (returns `seq`), `maxSeq(): number`, `since(seq: number, limit: number): { seq; change; callId; payload: CallRow }[]`, `activity(beforeSeq: number | null, limit: number): { seq; change; at: string; payload: CallRow }[]` (only rows where `change != 'unchanged'`, ordered by `seq DESC`).
  - `type StoredCall = CallRow & { contentHash: string; lastSeq: number | null }`.

- [ ] **Step 1: Write the failing tests** (`repos.spec.ts`).
  - Insert reference data, insert a call, and `get` round-trips every field.
  - `listStartedBetween` is half-open and joins `campaignName` and `locationName`. `campaignName` is `null` for a no-campaign call.
  - `append` returns 1, then 2.
  - `activity(null, 10)` excludes `unchanged` events and orders them newest first.
  - `since(1, 10)` returns only events with `seq > 1`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** with `better-sqlite3` prepared statements. Store timestamps as ISO strings, since comparing ISO strings sorts correctly for UTC `Z` values.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(repositories): in-memory sqlite schema and repositories`.

### Task 7: The ingestion service

**Files:**
- Create: `api/src/ingestion/ingest.ts`, `api/src/ingestion/content-hash.ts`, `api/src/ingestion/ingest.spec.ts`.

**Interfaces:**
- Consumes: `CallsRepo`, `EventsRepo` (Task 6), `CallRow` (Task 5).
- Produces:
  - `contentHash(row: CallRow): string`. A SHA-1 over every field except `updatedAt`, in a fixed key order, using `node:crypto`.
  - `createIngestor(repos: { calls: CallsRepo; events: EventsRepo }): { ingest(row: CallRow): IngestResult }`
  - `interface IngestResult { seq: number; change: ChangeKind; call: CallDto | null }`. `call` is `null` when `change === 'unchanged'`.

The rules come from design §4.2. They run in one transaction per row:

| Existing state | Incoming row | `change` | Write |
|---|---|---|---|
| none | any | `created` | insert, `last_seq = seq` |
| exists | `updatedAt <= stored.updatedAt` | `unchanged` | log only |
| exists, newer, same hash | — | `unchanged` | log; update `updated_at` only, with `last_seq` unchanged |
| exists, newer, stored outcome `null`, incoming not `null` | — | `outcome_resolved` | update, `last_seq = seq` |
| exists, newer, other difference | — | `updated` | update, `last_seq = seq` |

- [ ] **Step 1: Write the failing tests.**
  - A late outcome gives `created`, then `outcome_resolved`, and the stored outcome becomes `booked`.
  - A re-send gives `created`, then `unchanged` with `call === null`, while the stored `updatedAt` advances.
  - Out-of-order rows (the newer first) give `created`, then `unchanged`, and the stored state keeps the newer row.
  - Every call appends exactly one event.
  - **Property test** with `fast-check`: for any permutation of the rows in `calls.basic.csv`, ingesting them into a fresh database gives identical `calls` business fields plus `updatedAt`:

```ts
it('final state is independent of arrival order', () => {
  fc.assert(fc.property(fc.shuffledSubarray(rows, { minLength: rows.length }), (perm) => {
    expect(finalState(perm)).toEqual(finalState(rows));
  }));
});
```

- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** `contentHash` and `createIngestor`. Wrap each `ingest` call in `db.transaction`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(ingestion): order-safe idempotent ingestion with content hash`.

### Task 8: Simulated clock and replay engine

**Files:**
- Create: `api/src/replay/sim-clock.ts`, `api/src/replay/call-event-source.ts`, `api/src/replay/replay-engine.ts`, `api/src/replay/replay-engine.spec.ts`.

**Interfaces:**
- Produces:

```ts
export interface SimClock { asOf(): Date; reset(): void }
export function createSimClock(start: Date, speed: number, realNow: () => number): SimClock; // asOf = start + (realNow() - realStart) * speed

export interface CallEventSource { rowsSorted(): CallRow[]; lastCallStartedAt(): string | null } // port, design §3.3
export function createCsvReplaySource(rows: CallRow[]): CallEventSource; // sorted by updatedAt, then callId

export type ReplayState = 'replaying' | 'finished';
export interface AppliedEvent { seq: number; change: Exclude<ChangeKind, 'unchanged'>; call: CallDto }
export interface ReplayEngine {
  boot(): void;                       // creates the db, inserts reference data, applies rows with updatedAt <= start
  tick(): AppliedEvent[];             // applies rows with updatedAt <= asOf, returns the visible changes
  reload(): void;                     // new db, reseed, clock.reset(), replayEpoch += 1, then boot()
  snapshot(): { asOf: string; dataNow: string; provisionalFrom: string; replayEpoch: number; seq: number; state: ReplayState };
  repos(): { calls: CallsRepo; events: EventsRepo; reference: ReferenceRepo };
  onEvent(listener: (e: AppliedEvent) => void): () => void;
  onFinished(listener: () => void): () => void;
  onReloaded(listener: () => void): () => void;
}
export function createReplayEngine(opts: { dataset: ReturnType<typeof loadDataset>; start: Date; speed: number;
  provisionalHours: number; realNow: () => number }): ReplayEngine;
```

The engine starts with `replayEpoch = 1`. `dataNow = min(asOf, lastCallStartedAt)`. `reload()` replaces the database, so consumers must call `engine.repos()` each time they need a repository, and must never keep a reference across requests or events. The `state` becomes `finished` once every row has been applied, and `onFinished` fires exactly once per epoch. Timers live outside the engine (Task 18 calls `tick()` every 100 ms), which keeps the engine deterministic under test.

- [ ] **Step 1: Write the failing tests.** Use a fake `realNow` closure that the test advances.
  - After `boot()` with `start = 2026-10-29T12:00:00Z`, `calls.count()` equals the number of distinct calls whose first row has `updatedAt <= start`.
  - Advancing 60 s of real time at 60× gives `asOf = 2026-10-29T13:00:00Z`, and `tick()` returns only the changes with `updatedAt` in `(12:00, 13:00]`.
  - `dataNow` stops at `lastCallStartedAt` while `asOf` keeps advancing past it.
  - `provisionalFrom = asOf − 72 h`.
  - After the last row, the state is `finished` and `onFinished` fired once.
  - `reload()` sets `replayEpoch` to 2, resets `asOf` to the start, and makes `seq` restart. A re-send never appears in `tick()` output.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** the clock, the source and the engine. `boot()` applies the preloaded rows inside one transaction.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Update the README (Phase 1 built: ingestion rules, replay) and **commit**. Message: `feat(replay): simulated clock and replay engine with reload`.

---

## Phase 2: Metrics API

### Task 9: Time ranges and buckets

**Files:**
- Create: `api/src/services/time.ts`, `api/src/services/time.spec.ts`.

**Interfaces:**
- Produces:
  - `isValidZone(tz: string): boolean`
  - `resolveRange(input: { from?: string; to?: string; preset?: '7d'|'30d'|'60d' }, dataNow: string, tz: string): { from: string; to: string }`
  - `buildBuckets(from: string, to: string, interval: 'hour'|'day', tz: string): { start: string; end: string }[]`
  - `budgetDays(from: string, to: string, dataNow: string): number`

For presets (design §9.2): `to` is the start of the next local day after the day containing `dataNow`, and `from` is `to` minus N local days. Use Luxon throughout, never fixed offsets. Explicit `from`/`to` are returned unchanged. `budgetDays` is the fractional length of `[from, min(to, dataNow))` in days, floored at 0.

- [ ] **Step 1: Write the failing tests**, with exact values:

```ts
const DATA_NOW = '2026-10-30T02:22:51Z';
it('7d in America/New_York ends with Oct 29 local', () => {
  expect(resolveRange({ preset: '7d' }, DATA_NOW, 'America/New_York'))
    .toEqual({ from: '2026-10-23T04:00:00.000Z', to: '2026-10-30T04:00:00.000Z' });
});
it('7d in UTC ends with Oct 30 (partial)', () => {
  expect(resolveRange({ preset: '7d' }, DATA_NOW, 'UTC')).toEqual({ from: '2026-10-24T00:00:00.000Z', to: '2026-10-31T00:00:00.000Z' });
});
it('Phoenix uses UTC-7 with no DST', () => {
  expect(resolveRange({ preset: '7d' }, DATA_NOW, 'America/Phoenix').to).toBe('2026-10-30T07:00:00.000Z');
});
it('Europe/London works (outside the office zones; UK DST ended Oct 25, 2026, so GMT)', () => {
  expect(resolveRange({ preset: '7d' }, DATA_NOW, 'Europe/London').to).toBe('2026-10-31T00:00:00.000Z');
});
it('the DST-end day has 25 hourly buckets in America/New_York', () => {
  expect(buildBuckets('2026-11-01T04:00:00Z', '2026-11-02T05:00:00Z', 'hour', 'America/New_York')).toHaveLength(25);
});
it('daily buckets follow local midnights', () => {
  const b = buildBuckets('2026-10-23T04:00:00.000Z', '2026-10-30T04:00:00.000Z', 'day', 'America/New_York');
  expect(b).toHaveLength(7);
  expect(b[6]).toEqual({ start: '2026-10-29T04:00:00.000Z', end: '2026-10-30T04:00:00.000Z' });
});
it('budgetDays stops at dataNow', () => {
  expect(budgetDays('2026-10-29T02:22:51Z', '2026-11-01T00:00:00Z', DATA_NOW)).toBeCloseTo(1, 6);
});
it('isValidZone rejects unknown zones', () => { expect(isValidZone('Mars/Base')).toBe(false); expect(isValidZone('America/Phoenix')).toBe(true); });
```

- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** with Luxon (`DateTime.fromISO(x, { zone: 'utc' }).setZone(tz)`, `startOf('day')`, `plus`). Output ISO strings with `toUTC().toISO()`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(services): timezone-aware ranges and buckets`.

### Task 10: Rates and the Wilson interval

**Files:**
- Create: `api/src/services/stats.ts`, `api/src/services/stats.spec.ts`.

**Interfaces:**
- Produces:
  - `wilson(successes: number, n: number, z?: number): { low: number; high: number } | null` (returns `null` when n = 0)
  - `buildRate(successes: number, n: number, provisional: boolean): RateDto` (`value` is `null` when n = 0; `lowSample` is `n < 30`)
  - `LOW_SAMPLE_N = 30`

- [ ] **Step 1: Write the failing tests.**
  - `wilson(5, 20)` is approximately `{ low: 0.1119, high: 0.4687 }`, to 4 decimal places.
  - `wilson(0, 10).low === 0` and `wilson(10, 10).high === 1`.
  - `buildRate(0, 0, false)` equals `{ value: null, n: 0, ciLow: null, ciHigh: null, lowSample: true, provisional: false }`.
  - `buildRate(28, 112, true).lowSample === false`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** the Wilson score interval: center `(p + z²/2n)/(1 + z²/n)`, half-width `z·√(p(1−p)/n + z²/4n²)/(1 + z²/n)`, clamped to [0, 1].
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(services): rates with wilson intervals and low-sample flag`.

### Task 11: The metrics service

**Files:**
- Create: `api/src/services/metrics.ts`, `api/src/services/metrics.spec.ts`.

**Interfaces:**
- Consumes: `matchesSelection` (Task 4); `buildRate` (Task 10); `buildBuckets`, `budgetDays` (Task 9); `Campaign` (Task 5).
- Produces (all pure functions):
  - `outcomesBySource(calls: CallDto[], sel: Selection, ctx: MetricsContext): OutcomesBySourceDto`
  - `volume(calls: CallDto[], sel: Selection, interval: 'hour'|'day', ctx: MetricsContext): VolumeDto`
  - `interface MetricsContext { campaigns: Campaign[]; tz: string; dataNow: string; provisionalFrom: string }`

Rules (design §10, FR-4):
- **Two sets of calls.** The *count set* is the calls matching the full selection. The *rate set* is the calls matching with `{ ignoreOutcome: true }`. Counts, outcomes, revenue and volume come from the count set. Rates and budget per booking come from the rate set.
- **Rows.** Channel rows are listed in `CHANNELS` order, but only channels with at least one call in the rate set appear. Each channel's `children` are its campaigns (by `campaignId`), plus `channel/none` labelled `No campaign` when that channel has untracked calls. Campaign rows have an empty `children` array.
- **Rate provisional flag.** `provisional` is `sel.to > ctx.provisionalFrom`.
- **Budget per booking.**
  - For a campaign: `dailyBudgetUsd × budgetDays / booked`.
  - For a channel or the totals: the sum of the budgets of the campaigns with a budget above $0 in scope, times `budgetDays`, divided by the bookings from those campaigns.
  - It's `null` when that budget sum is 0, or when there are 0 bookings.
- **Volume buckets.** `partial` is `end > ctx.dataNow`. `provisional` is `end > ctx.provisionalFrom`.

- [ ] **Step 1: Write the failing tests** with a hand-built `CallDto[]`, 10 calls:
  - paid_search/cmp_02: 4 calls (booked, booked, missed, pending);
  - organic/cmp_08: 3 calls (qualified_lead, not_qualified, voicemail);
  - organic/none: 2 calls (booked, not_qualified);
  - display/cmp_06: 1 call (missed).

  Assertions:
  - The totals have `calls === 10`, `outcomes.pending === 1`, and `bookingRate.n === 9` with `value ≈ 3/9`.
  - The `organic` row has two children, `organic/cmp_08` and `organic/none` (label `No campaign`).
  - With `outcomes: ['booked']`, `totals.calls === 3` but `totals.bookingRate.value ≈ 3/9`. That pins the FR-4 rule.
  - The organic `budgetPerBookingUsd` is `null`, because its budget is $0.
  - `cmp_02` with `budgetDays = 1` gives `400 / 2 = 200`.
  - With `q: 'zzz'`, the `rows` array is empty, `totals.calls === 0` and `totals.bookingRate.value === null`.
  - `volume(...,'day')` over 7 New York days returns 7 buckets whose `calls` sum to the count set's size. The last bucket has `partial` true when `dataNow` falls inside it.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** `outcomesBySource` and `volume`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(services): outcomes-by-source and volume metrics`.

### Task 12: HTTP layer: validation, envelope, `/meta` and `/metrics/*`

**Files:**
- Create: `api/src/http/query-schema.ts`, `api/src/http/problem.ts`, `api/src/http/envelope.ts`, `api/src/http/routes.ts`, `api/src/http/routes.spec.ts`.
- Modify: `api/src/http/app.ts` (`AppDeps` becomes `{ engine: ReplayEngine; dataQuality: { rowsRead: number; rejected: Record<string, number> } }`; mount the routes under `/api/v1`).
- Modify: `api/src/http/app.spec.ts`. Its `/healthz` and 404 tests build their deps with the same fixture-booted engine helper the route tests use. Put that helper in `api/test/helpers.ts`, as `bootTestEngine()`.

**Interfaces:**
- Produces:
  - `parseSelectionQuery(query: unknown, ctx: { dataNow: string }): { ok: true; sel: Selection; tz: string } | { ok: false; invalidParams: { name: string; reason: string }[] }`
  - `envelope<T>(engine: ReplayEngine, data: T): Envelope<T>`
  - `problem(res, status, title, detail?, invalidParams?)`
- Routes:
  - `GET /api/v1/meta`
  - `GET /api/v1/metrics/outcomes-by-source`
  - `GET /api/v1/metrics/volume?interval=hour|day`

  Each metrics route loads its calls with `listStartedBetween(sel.from, sel.to)`, then calls the Task 11 function with `ctx` built from `engine.snapshot()` and the reference repo.

Query rules:
- `source` and `outcome` are repeatable. They accept `?source=a&source=b`; reject a comma-joined form. Each `source` must pass `parseSourceKey`.
- Unknown keys are ignored.
- `tz` defaults to `UTC` when absent, though the web client always sends it. It's validated with `isValidZone` (Task 9).
- `from` and `to` must be ISO instants, both or neither, with `from < to`. When they're absent, `preset` (`7d`, `30d` or `60d`, default `7d`) is resolved with `resolveRange(…, dataNow, tz)` (Task 9).
- `q` is limited to 100 characters.

- [ ] **Step 1: Write the failing tests** (supertest against `createApp`, with an engine booted on the fixtures):
  - `GET /api/v1/meta` returns 200. `data.channels` has 6 entries, `data.campaigns` has 12, and `meta` has every `ResponseMeta` key, with `replayEpoch === 1`.
  - `GET /api/v1/metrics/outcomes-by-source?tz=America/New_York` returns 200 with `data.totals.level === 'total'`.
  - `?from=banana`, `?tz=Mars/Base`, `?source=tv`, `?outcome=won`, `?from=2026-10-29T00:00:00Z` (without `to`) and `from > to` each return **400** `application/problem+json`, whose `invalidParams[0].name` names the offending parameter.
  - `GET /api/v1/metrics/volume?interval=week` returns 400.
  - Every response carries `meta.dataNow <= meta.asOf`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** the schemas (zod), the problem helper, the envelope and the routes.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Create `api/src/index.ts`.**
  1. `loadDataset(process.env.DATA_DIR)`.
  2. `createReplayEngine` with the Global Constraints defaults, then `boot()`.
  3. `createApp`, `http.createServer(app).listen(PORT)`.
  4. A `setInterval(() => engine.tick(), 100)`.

  Run `DATA_DIR=../challenge-docs npm run dev --prefix api`, then `curl -s "localhost:3000/api/v1/metrics/outcomes-by-source?tz=America/New_York" | head -c 300`. Expected: JSON with `"meta"`.
- [ ] **Step 6:** Update the README (Phase 2 built: metrics API, the booking-rate definition, intervals) and **commit**. Message: `feat(http): validated metrics api with envelope and problem+json`.

---

## Phase 3: Dashboard v1 (the required feature, end to end)

### Task 13: Web data layer: ApiService, URL state and formatting

**Files:**
- Create: `web/src/app/services/api.service.ts` (+ `.spec.ts`), `web/src/app/services/dashboard-query.ts` (+ `.spec.ts`), `web/src/app/services/dashboard-query.service.ts` (+ `.spec.ts`), `web/src/app/services/format.ts` (+ `.spec.ts`).
- Install in `web`: `luxon @types/luxon`.

**Interfaces:**
- Produces:

```ts
// dashboard-query.ts (pure functions)
export type Preset = '7d' | '30d' | '60d';
export interface DashboardQuery { preset: Preset; from: string | null; to: string | null; // from/to = 'YYYY-MM-DD' local dates (inclusive)
  sources: SourceKey[]; outcomes: OutcomeOrPending[]; q: string; tz: string }
export function parseDashboardQuery(params: ParamMap, browserTz: string): DashboardQuery; // invalid values are dropped, never thrown
export function toQueryParams(q: DashboardQuery, browserTz: string): Params;           // omits defaults (preset 7d, empty lists, browser tz)
export function toApiParams(q: DashboardQuery): Record<string, string | string[]>;
// always sends tz; sends preset, or (for a custom range) from=startOf(from) and to=startOf(to + 1 day) as instants in q.tz;
// sends source[], outcome[] and q only when non-empty
export function activeFilterCount(q: DashboardQuery, browserTz: string): number;
// dashboard-query.service.ts
@Injectable({ providedIn: 'root' }) export class DashboardQueryService {
  readonly query$: Observable<DashboardQuery>; // from ActivatedRoute.queryParamMap, shareReplay(1)
  update(changes: Partial<DashboardQuery>, replaceUrl?: boolean): void; // merges, then router.navigate with toQueryParams
  reset(): void;
}
// api.service.ts
@Injectable({ providedIn: 'root' }) export class ApiService {
  meta(): Observable<Envelope<MetaDto>>;
  outcomesBySource(params: Record<string, string | string[]>): Observable<Envelope<OutcomesBySourceDto>>;
  volume(params: Record<string, string | string[]>, interval: 'hour' | 'day'): Observable<Envelope<VolumeDto>>;
  activity(params: Record<string, string | string[]>, before: number | null, limit?: number): Observable<Envelope<ActivityPageDto>>;
  reload(): Observable<{ replayEpoch: number }>;
}
// format.ts
export function formatPercent(v: number | null): string;       // null gives '—', 0.2345 gives '23%'
export function formatUsd(v: number | null): string;           // null gives 'n/a', 432894 gives '$432,894'
export function formatDateTime(iso: string, tz: string): string; // 'Oct 29, 14:03'
export function formatRelative(iso: string, asOf: string): string; // '3 min ago', '2 days ago'
```

- [ ] **Step 1: Write the failing tests.**
  - `parseDashboardQuery` with `from=banana`, `tz=Mars/Base`, `source=tv` and `outcome=won` returns the defaults: `preset '7d'`, the browser timezone, and empty lists. That pins Review Focus 2.
  - `toApiParams({ from: '2026-10-23', to: '2026-10-29', tz: 'America/New_York', … })` gives `from: '2026-10-23T04:00:00.000Z'` and `to: '2026-10-30T04:00:00.000Z'`.
  - Parsing the output of `toQueryParams` round-trips.
  - `activeFilterCount` counts sources, outcomes, `q`, a non-default preset or a custom range, and a non-browser timezone.
  - `ApiService` uses `HttpTestingController`: `outcomesBySource({ source: ['a', 'b'] })` requests `/api/v1/metrics/outcomes-by-source?source=a&source=b`.
  - `formatPercent(null) === '—'`.
- [ ] **Step 2:** Run `npm test --prefix web -- --watch=false`. Expected: FAIL.
- [ ] **Step 3: Implement** the four files. Validate time zones with `Intl.supportedValuesOf('timeZone')`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(web): api client, url-backed dashboard query, formatters`.

### Task 14: Page layout and the data service

**Files:**
- Create: `web/src/app/services/dashboard-data.service.ts` (+ `.spec.ts`).
- Modify: `web/src/app/pages/dashboard/dashboard-page.{ts,html,scss,spec.ts}`.

**Interfaces:**
- Consumes: `DashboardQueryService.query$`, `ApiService` (Task 13).
- Produces:

```ts
export type Loadable<T> = { state: 'loading' } | { state: 'error' } | { state: 'loaded'; value: T };
@Injectable({ providedIn: 'root' }) export class DashboardDataService {
  readonly meta$: Observable<Loadable<Envelope<MetaDto>>>;
  readonly outcomes$: Observable<Loadable<Envelope<OutcomesBySourceDto>>>;
  readonly refresh$: Subject<void>;   // Task 20 pushes live triggers here
  readonly retry$: Observable<void>;  // emits on retry(); the activity feed (Task 19) also refetches on it
  retry(): void;
}
```

`outcomes$` is `combineLatest([query$, refresh$.pipe(startWith(undefined))])`, then `switchMap(api call)`. The first load shows `loading`. A refresh keeps showing the last loaded value until the new one arrives (a quiet reload), and an error maps to `{ state: 'error' }`.

The page layout follows design §2.1:
- **Top bar.** A sticky `.top-bar` containing `.top-bar-inner` with `role="search"`. In this task it holds the search field (disabled, wired in Task 25) and a `<ng-content>`-free slot for the replay control (Task 20).
- **`.layout` grid.** `240px 1fr` from 1024 px; the sidebar `<aside>` renders only when `isDesktop$` is true. The sidebar is `position: sticky`, with `top: calc(var(--app-top-bar-height) + 16px)`, and scrolls internally when it's taller than the viewport.
- **Main column.** A `<section>` holding the KPI header and the source table.
- **`isDesktop$`.** `BreakpointObserver.observe('(min-width: 1024px)')`.

- [ ] **Step 1: Write the failing tests.**
  - `DashboardDataService` emits `loading`, then `loaded`.
  - On an HTTP error it emits `error`, and `retry()` reloads.
  - A refresh doesn't emit `loading` again.
  - The page renders `.top-bar` and a `main` landmark.
  - The page shows `Couldn't load dashboard data` with a `Retry` button when `outcomes$` is in the `error` state.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** the service and the layout.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(web): dashboard layout and data service`.

### Task 15: KPI header and rate cell

**Files:**
- Create: `web/src/app/components/kpi-header/kpi-header.{ts,html,scss,spec.ts}`, `web/src/app/components/rate-cell/rate-cell.{ts,html,scss,spec.ts}`.

**Interfaces:**
- `RateCell`, selector `app-rate-cell`: `@Input({ required: true }) rate!: RateDto`.
  - It shows `formatPercent(rate.value)`, a CSS whisker (a track with an interval bar from `ciLow` to `ciHigh` and a dot at `value`) and `n = {n}`.
  - When `lowSample` is true, the cell is greyed and carries the text `low sample`. When `provisional` is true, it carries a `provisional` badge with the exact tooltip text from Global Constraints.
  - The `matTooltip` and the `aria-label` read `"{value} (95% CI {low}–{high}), n = {n}"`.
- `KpiHeader`, selector `app-kpi-header`:
  - `@Input({ required: true }) totals!: SourceMetrics`
  - `@Input() outcomeFilterActive = false`
  - It shows five tiles: Calls, Answer rate, Booking rate, Revenue, and Est. budget per booking (with the caption "Budget, not spend").
  - When `outcomeFilterActive` is true, it shows `Rates include all outcomes`.

- [ ] **Step 1: Write the failing tests.**
  - The rate cell renders `—` and no whisker when `value` is `null`.
  - It shows `low sample` when n is 20.
  - Its `aria-label` is `"23% (95% CI 18%–29%), n = 112"`, given `{ value: .23, ciLow: .18, ciHigh: .29, n: 112 }`.
  - The KPI header shows `$432,894` given `revenueUsd: 432894`.
  - It shows `Rates include all outcomes` only when the input is true.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** both components. **Before choosing colours, invoke the `dataviz` skill.** Use its palette for the six outcome colours, and put them in `styles.scss` as `--outcome-booked`, `--outcome-qualified_lead`, `--outcome-not_qualified`, `--outcome-missed`, `--outcome-voicemail` and `--outcome-pending`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(web): kpi header and rate cell with interval whisker`.

### Task 16: The outcomes-by-source Material table

**Files:**
- Create: `web/src/app/components/source-table/source-table.{ts,html,scss,spec.ts}`, `web/src/app/components/source-table/flatten.ts` (+ `.spec.ts`).
- Modify: `dashboard-page.html`. Render `<app-kpi-header>` and `<app-source-table>` from `outcomes$`.

**Interfaces:**
- `flattenRows(rows: SourceMetrics[], expanded: ReadonlySet<string>, sort: { active: string; direction: 'asc'|'desc'|'' }): SourceMetrics[]`. A pure function. It sorts channels, inserts each expanded channel's children directly after it, and sorts children only among themselves.
- `SourceTable`, selector `app-source-table`:
  - `@Input({ required: true }) data!: OutcomesBySourceDto`
  - Internal `expanded$ = new BehaviorSubject<ReadonlySet<string>>(new Set())` and `sort$ = new BehaviorSubject<Sort>({ active: '', direction: '' })`.
  - `rows$ = combineLatest([data$, expanded$, sort$]).pipe(map(flatten))`, where `data$` is a `BehaviorSubject` set from an `@Input` setter.
  - The template uses `mat-table [dataSource]="rows$ | async"`, `matSort (matSortChange)="sort$.next($event)"`, and a footer row bound to `data.totals`.
- Columns, in this order:
  1. `source` (sticky; an expand button with `aria-expanded` on channel rows; campaign rows indented)
  2. `calls`
  3. `booked`, `qualified_lead`, `not_qualified`, `missed`, `voicemail`, `pending`
  4. `bookingRate` (`app-rate-cell`), `qualifiedRate`, `answerRate`
  5. `revenue`
  6. `budgetPerBooking`

  Below 600 px, only `source`, `calls`, `bookingRate` and `revenue` are displayed. Use a `BreakpointObserver` stream feeding `displayedColumns$`.
- Empty state: when `data.rows` is empty, show `No calls match these filters` (Review Focus 1).

- [ ] **Step 1: Write the failing tests.**
  - `flattenRows`, sorted by `calls` descending with `paid_search` expanded, gives the order: paid_search, then its campaigns by calls descending, then the next channel.
  - A collapsed channel hides its children.
  - Clicking the expand button toggles `aria-expanded` and shows the child rows.
  - The footer shows the totals' calls.
  - The empty state renders for `rows: []`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** `flattenRows` and `SourceTable`, and wire them into the page.
- [ ] **Step 4:** Run the tests. Expected: PASS. Then manual check: run the api dev server and `npm start --prefix web`, and open `http://localhost:4200`. The table shows 6 channels, and Paid search expands to 4 campaigns plus "No campaign".
- [ ] **Step 5:** Update the README (Phase 3 built: the required feature on screen) and **commit**. Message: `feat(web): outcomes-by-source material table with drill-down`.

---

## Phase 4: Real time

### Task 17: The WebSocket hub

**Files:**
- Create: `api/src/realtime/hub.ts`, `api/src/realtime/hub.spec.ts`.

**Interfaces:**
- Consumes: `ReplayEngine` (Task 8), message types (Task 4).
- Produces:

```ts
export interface RealtimeHub { broadcast(msg: ServerMessage): void; clientCount(): number; close(): Promise<void> }
export function createRealtimeHub(opts: { server: http.Server; engine: ReplayEngine; path?: string; // '/api/v1/ws'
  pingIntervalMs?: number; tickIntervalMs?: number; maxBufferedBytes?: number; resyncMaxEvents?: number }): RealtimeHub;
// defaults: 15_000, 2_000, 1_000_000, 1_000
```

Behaviour (design §6):
- **Connection.** `WebSocketServer({ noServer: true })` handles `upgrade` on `path`, and destroys the socket for any other path.
- **Subscribe.** The first message must be `subscribe`; anything else closes the socket with code 1008.
  - If the client's `replayEpoch` equals the current epoch, `lastSeq` isn't null, and `engine.repos().events.maxSeq() - lastSeq <= resyncMaxEvents`: send `subscribed {resync:'replay'}`, then a `call.upserted` for each event in `events.since(lastSeq)` whose change isn't `unchanged`, in `seq` order.
  - Otherwise, send `subscribed {resync:'snapshot'}`.
- **Messages.** The hub subscribes to `engine.onEvent` (sends `call.upserted`), `onFinished` (`replay.finished`) and `onReloaded` (`replay.reloaded`). A `clock.tick` goes to every client every `tickIntervalMs` while `state === 'replaying'`.
- **Liveness.** Ping every `pingIntervalMs`, and terminate clients that didn't answer the previous ping.
- **Backpressure.** If `ws.bufferedAmount > maxBufferedBytes`, terminate that client.

- [ ] **Step 1: Write the failing tests.** Use a real `http.Server` on port 0, a `ws` client, a fake engine with controllable events, and short intervals.
  - Subscribe with `replayEpoch: null` and receive `subscribed {resync:'snapshot'}`.
  - Subscribe with the current epoch and `lastSeq: 2` after events 3 and 4 exist: receive `replay`, then `call.upserted` with seq 3, then seq 4.
  - Send `{type:'hello'}` and the socket closes with code 1008.
  - `engine` emits `reloaded`, and every client receives `replay.reloaded`.
  - With `tickIntervalMs: 20`, a client receives at least one `clock.tick` within 100 ms.
  - An upgrade on `/other` is refused.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** the hub.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(realtime): websocket hub with subscribe, resync, heartbeat`.

### Task 18: The activity and reload endpoints, and server wiring

**Files:**
- Modify: `api/src/http/routes.ts`, `api/src/http/routes.spec.ts`, `api/src/index.ts`.

**Interfaces:**
- `GET /api/v1/activity?…selection…&before=<seq>&limit=<1..200, default 50>` returns `Envelope<ActivityPageDto>`.
  - Entries come from `events.activity(before, …)`. The `kind` mapping is `created → new_call`, `outcome_resolved → outcome_arrived` and `updated → call_updated`.
  - `entry.call` is the event's payload mapped to a `CallDto`, meaning its state at that moment.
  - **Filtering uses the call's current state** (`calls.get(callId)` → `toDto`) with `matchesSelection` (design §7.3). The route keeps reading pages until it has `limit` matching entries or the log is exhausted.
  - `nextCursor` is the last entry's `seq`, or `null`.
- `POST /api/v1/replay/reload` calls `engine.reload()` and returns `200 { replayEpoch }`. This is the only write endpoint.
- `index.ts` creates the hub on the HTTP server. The 100 ms tick interval stays.

- [ ] **Step 1: Write the failing tests.**
  - The activity route on the fixtures excludes the re-send's second row.
  - A late outcome yields both a `new_call` entry (with `call.outcome === 'pending'`) and an `outcome_arrived` entry.
  - With `outcome=booked`, **both** entries for that call are returned, because filtering uses current state.
  - `before` pages correctly, and `limit=0` returns 400.
  - `POST /replay/reload` returns `{ replayEpoch: 2 }`, and a following `GET /meta` has `meta.replayEpoch === 2`.
  - `GET /replay/reload` returns 404.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** the routes and the wiring.
- [ ] **Step 4:** Run the tests. Expected: PASS. Run the dev server, then `npx wscat -c ws://localhost:3000/api/v1/ws` and send `{"type":"subscribe","v":1,"replayEpoch":null,"lastSeq":null}`. Expected: `subscribed`, then `clock.tick` and `call.upserted` messages.
- [ ] **Step 5: Commit.** Message: `feat(http): activity feed and replay reload endpoints`.

### Task 19: LiveStreamService and the activity feed state (web)

**Files:**
- Create: `web/src/app/services/live-stream.service.ts` (+ `.spec.ts`), `web/src/app/services/activity-feed.service.ts` (+ `.spec.ts`), `web/src/app/services/feed-reducer.ts` (+ `.spec.ts`).

**Interfaces:**
- Consumes: `Loadable<T>` from `dashboard-data.service.ts` (Task 14), `ApiService.activity` and `DashboardQueryService.query$` (Task 13), `matchesSelection` (Task 4).

```ts
export type ConnectionStatus = 'live' | 'reconnecting' | 'offline';
export const WEBSOCKET_FACTORY = new InjectionToken<(cfg: WebSocketSubjectConfig<unknown>) => WebSocketSubject<unknown>>('ws factory'); // default: rxjs webSocket
@Injectable({ providedIn: 'root' }) export class LiveStreamService {
  readonly status$: Observable<ConnectionStatus>;     // BehaviorSubject-backed
  readonly messages$: Observable<ServerMessage>;      // shared; connecting starts on first subscriber
  lastEpoch: number | null; lastSeq: number | null;   // updated from messages, sent in 'subscribe' on (re)connect
}
// feed-reducer.ts (pure)
export interface FeedState { epoch: number | null; highWater: number; entries: ActivityEntryDto[]; buffered: ServerMessage[]; ready: boolean }
export function initialFeed(): FeedState;
export function applySnapshot(s: FeedState, page: Envelope<ActivityPageDto>): FeedState; // sets epoch, highWater = meta.seq, entries, replays buffered with seq > highWater
export function applyMessage(s: FeedState, m: ServerMessage, matches: (c: CallDto) => boolean): FeedState; // buffers until ready; ignores seq <= highWater; caps at 100; epoch change resets
@Injectable({ providedIn: 'root' }) export class ActivityFeedService {
  readonly feed$: Observable<Loadable<FeedState>>;
}
```

LiveStreamService behaviour (design §6.3):
- **Connection.** `webSocket({ url: <same-origin ws(s)://host>/api/v1/ws, openObserver })`. On open, send `subscribe` with `lastEpoch` and `lastSeq`.
- **Liveness.** If 10 s pass with no message while the last known state is `replaying`, error the socket so `retry` reconnects. The timer is suspended after `replay.finished`.
- **Reconnect.** `retry({ delay: (_, n) => timer(min(1000 * 2 ** (n - 1), 30000) + random(0..250)), resetOnSuccess: true })`.
- **Status.** `live` after `subscribed`, `reconnecting` while retrying, and `offline` once the browser reports `navigator.onLine === false` or 3 consecutive attempts have failed.

ActivityFeedService behaviour:
1. On each query change, subscribe to `messages$` and buffer.
2. Fetch `api.activity(params, null, 100)`, then `applySnapshot`.
3. Apply each subsequent message with `matches = (c) => matchesSelection(c, selectionFromQuery)`.
4. On `subscribed {resync:'snapshot'}`, `replay.reloaded` or `DashboardDataService.retry$`, refetch the snapshot.
5. **Discard any snapshot whose `meta.replayEpoch` is older than the newest epoch already seen** (Review Focus 3).

- [ ] **Step 1: Write the failing tests.**
  - Reducer: messages buffered before the snapshot are applied after it only when `seq > highWater`, so there are no duplicates or gaps.
  - The cap is 100, and an epoch change clears the entries.
  - A `call.upserted` whose call doesn't match is ignored.
  - LiveStreamService, with a fake `WEBSOCKET_FACTORY` subject:
    - It sends `subscribe` with the last epoch and seq after a reconnect.
    - Its status goes `reconnecting` → `live`.
    - With `vi.useFakeTimers()`, the retry delays are within [1000, 1250], then [2000, 2250], then [4000, 4250].
    - Liveness: 10 s of silence triggers a reconnect, but not after `replay.finished`.
  - ActivityFeedService: a stale snapshot (epoch 1, arriving after `replay.reloaded` with epoch 2) is discarded.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** the three files.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(web): live stream with resync and activity feed state`.

### Task 20: Activity feed, replay control, live refresh and the latency readout

**Files:**
- Create: `web/src/app/components/activity-feed/activity-feed.{ts,html,scss,spec.ts}`, `web/src/app/components/replay-control/replay-control.{ts,html,scss,spec.ts}`, `web/src/app/services/latency-recorder.service.ts` (+ `.spec.ts`).
- Modify: `dashboard-data.service.ts`. `refresh$` is fed from `LiveStreamService.messages$`: the `call.upserted` and `replay.reloaded` messages, then `auditTime(250)`. Also discard any response whose `meta.replayEpoch` is older than the newest epoch seen.
- Modify: `dashboard-page.*`. Place the replay control in the top bar and the feed below the table. Add a `MatSnackBar` message `Replay restarted` after a reload.

**Interfaces:**
- `ActivityFeed`, selector `app-activity-feed`:
  - `@Input({ required: true }) feed!: Loadable<FeedState>`, `@Input({ required: true }) tz!: string`, `@Input({ required: true }) asOf!: string`.
  - A `new_call` entry reads `New call · {channel label}{ › campaign} · {location} · {outcome or 'pending'}`.
  - An `outcome_arrived` entry reads `Outcome arrived · call from {formatRelative(call.startedAt, asOf)} → {outcome}{, $revenue}`.
  - The list has `aria-live="off"`, and the host has `data-testid="activity-feed"`.
- `ReplayControl`, selector `app-replay-control`:
  - `@Input() meta: ResponseMeta | null`, `@Input() speed = 60` (from `MetaDto.replay.speed`), `@Input() tz!: string`, `@Input() connection: ConnectionStatus`, `@Input() busy = false`, `@Output() reload = new EventEmitter<void>()`.
  - Its status text follows the three exact strings in Global Constraints. "Replaying late outcomes" applies when `asOf > dataNow` and the state is `replaying`.
  - The `RELOAD DATA SET` button is disabled while `busy`.
  - The host element has `data-testid="replay-control"` and the attribute `data-replay-epoch` (both used by Task 21).
- `LatencyRecorder`: `recordEmitted(seq, emittedAt)`, `recordRendered(highWaterSeq)`, `p95(): number | null`.
  - The feed records on render. The charts record on `(chartFinished)` in Task 23; the table records when `outcomes$` emits a loaded value.
  - When `isDevMode()`, it logs `latency p95 {x} ms (targets 1000 / 200)` every 30 s.
- The page's reload flow: `busy$` is a `BehaviorSubject<boolean>`. Clicking sets it to true, calls `api.reload()`, then `finalize` sets it back to false.

- [ ] **Step 1: Write the failing tests.**
  - The feed renders both entry kinds with the exact texts.
  - The replay control shows `Replaying · as of Oct 29, 14:03 · 60×` (given a `tz` of America/New_York and the corresponding `asOf`), and `Replay finished · calls through …` once finished.
  - The button is disabled while `busy` and emits `reload` on click.
  - The connection chip shows `Live`, `Reconnecting` or `Offline`.
  - `DashboardDataService` with fake messages: three `call.upserted` within 250 ms cause exactly one refetch, and a response with an older epoch doesn't replace a newer one.
  - `LatencyRecorder.p95()` of [100…2000 ms] is in range.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** the components and the wiring.
- [ ] **Step 4:** Run the tests. Expected: PASS. Manual check with both dev servers: the feed shows new entries every few seconds. Press RELOAD DATA SET, and the status returns to `as of Oct 29, 08:0x` (New York) and the feed refreshes.
- [ ] **Step 5: Commit.** Message: `feat(web): live activity feed, replay control, throttled refresh`.

### Task 21: Playwright smoke test

**Files:**
- Create: `web/playwright.config.ts` (`baseURL: 'http://localhost:8080'`, Chromium only, `timeout: 90_000`) and `web/e2e/smoke.spec.ts`.
- Modify: `web/package.json`. Add the devDependency `@playwright/test` and the scripts `"e2e": "playwright test"` and `"e2e:install": "playwright install chromium"`.

- [ ] **Step 1: Write the test** `smoke.spec.ts`:

```ts
test('dashboard renders, goes live, and reloads', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Paid search' })).toBeVisible();
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 15_000 });
  const feed = page.getByTestId('activity-feed');
  const before = await feed.getByRole('listitem').first().textContent();
  await expect.poll(async () => feed.getByRole('listitem').first().textContent(), { timeout: 60_000 }).not.toBe(before);
  const control = page.getByTestId('replay-control');
  const epoch = Number(await control.getAttribute('data-replay-epoch'));
  await page.getByRole('button', { name: 'RELOAD DATA SET' }).click();
  await expect(control).toHaveAttribute('data-replay-epoch', String(epoch + 1));
  await expect(page.getByText('Replay restarted')).toBeVisible();
});
```

- [ ] **Step 2:** Run `docker compose up -d --build && npm run e2e:install --prefix web && npm run e2e --prefix web`. Expected: 1 passed. Then `docker compose down`.
- [ ] **Step 3:** Update the README (Phase 4 built: real time, reload, how to run `npm run e2e`) and **commit**. Message: `test(e2e): playwright smoke test against docker compose`.

---

## Phase 5: Volume over time

### Task 22: The volume chart

**Files:**
- Create: `web/src/app/components/volume-chart/volume-chart.{ts,html,scss,spec.ts}`, `web/src/app/components/volume-chart/chart-options.ts` (+ `.spec.ts`).
- Modify: `dashboard-data.service.ts`. Add `volume$` (driven by `query$`, `interval$` and `refresh$`) and `interval$ = new BehaviorSubject<'hour'|'day'>('day')`.
- Modify: `dashboard-page.html`. Place it between the table and the feed.
- Install in `web`: `echarts ngx-echarts`. Before installing, check with `npm view ngx-echarts peerDependencies` that it supports Angular 22.

**Interfaces:**
- `buildVolumeOptions(volume: VolumeDto, colors: Record<OutcomeOrPending, string>): EChartsOption`. A pure function:
  - one stacked bar series per outcome, plus pending;
  - x-axis labels from `formatDateTime` in `volume.tz` (hour: `HH:mm`, day: `EEE MMM d`);
  - each provisional bucket's data items get `itemStyle.decal = { symbol: 'rect', dashArrayX: [1, 0], dashArrayY: [2, 4], rotation: -Math.PI / 4 }`;
  - partial buckets get a `markArea` labelled `partial`;
  - `aria: { enabled: true, decal: { show: false } }`.
- `VolumeChart`, selector `app-volume-chart`:
  - `@Input({ required: true }) volume!: VolumeDto`, `@Input() interval: 'hour'|'day' = 'day'`, `@Output() intervalChange = new EventEmitter<'hour'|'day'>()`, `@Output() rendered = new EventEmitter<void>()` (from `chartFinished`).
  - A Material button toggle switches Hourly and Daily, and a "View as table" toggle renders a `<table>` of the buckets (NFR-5).
  - Register `provideEchartsCore({ echarts })`, with only `BarChart`, `GridComponent`, `TooltipComponent`, `LegendComponent`, `MarkAreaComponent`, `AriaComponent` and `CanvasRenderer`.

- [ ] **Step 1: Invoke the `dataviz` skill**, then **write the failing tests.**
  - `buildVolumeOptions` with 7 day buckets, where the last 3 are provisional, gives 6 series of 7 points each, and only the last 3 data items carry `decal`.
  - A partial bucket produces a `markArea`.
  - The component toggles to the table view, which shows 7 rows.
  - Clicking "Hourly" emits `intervalChange('hour')`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** the chart and `volume$`, using `ApiService.volume` (Task 13).
- [ ] **Step 4:** Run the tests. Expected: PASS. Manual check: the daily view shows 7 bars ending Thu Oct 29 (New York), with the last 3 hatched.
- [ ] **Step 5:** Update the README (Phase 5 built) and **commit**. Message: `feat(web): call volume chart with provisional hatching and table view`.

---

## Phase 6: Filters and search

### Task 23: The filters panel

**Files:**
- Create: `web/src/app/components/filters-panel/filters-panel.{ts,html,scss,spec.ts}`.

**Interfaces:**
- `FiltersPanel`, selector `app-filters-panel`, is presentational and shared by the sidebar and the drawer:
  - `@Input({ required: true }) value!: DashboardQuery`, `@Input() meta: MetaDto | null = null`, `@Input() browserTz!: string`, `@Output() readonly valueChange = new EventEmitter<DashboardQuery>()`.
  - Controls, top to bottom:
    1. **Date range.** A `mat-button-toggle-group` with `Last 7 days`, `Last 30 days`, `Last 60 days` and `Custom`. `Custom` reveals a `mat-date-range-input` (native date adapter) whose dates become `YYYY-MM-DD`, and the range is limited to `meta.dataset` bounds. Choosing a preset clears the custom `from`/`to`.
    2. **Marketing source.** A `fieldset` of channel checkboxes. Each channel has nested checkboxes for its campaigns and `No campaign`, built from `meta.campaigns`. A channel checkbox selects the channel key; it's indeterminate when only some of its campaign keys are selected.
    3. **Outcome.** Checkboxes for the six values, plus the hint `Rates include all outcomes` while any is checked.
    4. **Timezone.** A `mat-select` with the browser's zone (labelled `Browser ({tz})`), the five office zones from `meta.locations` (deduplicated) and `UTC`.
  - Every change emits `{ ...value, ...changes }`. Nothing is mutated.

- [ ] **Step 1: Write the failing tests.**
  - Choosing `Last 30 days` emits `preset: '30d', from: null, to: null`.
  - Ticking `Paid search` emits `sources: ['paid_search']`.
  - Ticking one paid-search campaign makes the channel checkbox indeterminate.
  - Ticking `Booked` shows the hint.
  - With browser zone `Europe/London`, the timezone select offers `Browser (Europe/London)`, the 5 office zones and `UTC` (Review Focus 5).
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** the panel.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(web): filters panel`.

### Task 24: The filters drawer

**Files:**
- Create: `web/src/app/components/filters-drawer/filters-drawer.{ts,html,scss,spec.ts}`.

**Interfaces:**
- `FiltersDrawer` is opened with `MatDialog.open<FiltersDrawer, FiltersDrawerData, DashboardQuery>`. `interface FiltersDrawerData { query: DashboardQuery; meta: MetaDto | null; browserTz: string }`.
- It holds `draft$ = new BehaviorSubject<DashboardQuery>(data.query)` and renders `<app-filters-panel [value]="draft$ | async" (valueChange)="draft$.next($event)">`.
- `Clear all` resets the draft to the defaults from `parseDashboardQuery(convertToParamMap({}), browserTz)`. `Apply` closes the dialog with the draft. Closing any other way (Escape, the ✕ button) returns `undefined`.
- Dialog options used by the page: `position: { top: '0', right: '0' }`, `width: 'min(360px, 100vw)'`, `height: '100%'`, `maxHeight: '100vh'`, `panelClass: 'filters-drawer'`.

- [ ] **Step 1: Write the failing tests.**
  - Edits change the draft but not the original query.
  - `Apply` closes the dialog with the draft.
  - `Clear all` resets the draft to the defaults.
  - The ✕ button closes the dialog with `undefined`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** the drawer.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(web): mobile filters drawer`.

### Task 25: Search and filter wiring

**Files:**
- Modify: `dashboard-page.{ts,html,scss,spec.ts}`.

**Behaviour:**
- **Search.** `search = new FormControl('', { nonNullable: true })` in the top bar.
  - Its placeholder is `Search campaigns, locations, tracking numbers, call IDs`, with `aria-label="Search calls"` and a clear (✕) button.
  - `valueChanges` → `debounceTime(300)` → `map(trim)` → `distinctUntilChanged()` → `query.update({ q }, true)` (which replaces the history entry).
  - URL → field: when `query$` emits a `q` different from the field's trimmed value, `setValue(q, { emitEvent: false })`.
- **Desktop** (`isDesktop$` true): `<aside>` holds `<h2>Filters</h2>` and `<app-filters-panel (valueChange)="query.update($event)">`.
- **Narrow screens:** a `Filters` button (with the active count, for example `Filters (2)`) opens the drawer. A non-`undefined` result goes to `query.update`.
- Pass `outcomeFilterActive` (whether any outcome is selected) to `KpiHeader`.
- **Empty states.** When a selection matches nothing, the table shows `No calls match these filters` with a `Clear filters` button. Add `@Output() clearFilters = new EventEmitter<void>()` to `SourceTable` (Task 16) and emit it from that button. The page handles it by calling `query.reset()` and clearing the search field.

- [ ] **Step 1: Write the failing tests.** Use the router testing harness and `vi.useFakeTimers()`.
  - Typing `northside` updates the URL to `?q=northside` only after 300 ms.
  - Navigating to `?q=paid` puts `paid` in the field without triggering another navigation.
  - With the viewport set below 1024 px, the `Filters (1)` button shows when one filter is active, and applying the drawer navigates.
  - `Clear filters` empties both the URL and the field.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** the wiring.
- [ ] **Step 4:** Run the tests. Expected: PASS. Manual check: search `Northside`, and every widget narrows, and the feed only shows Northside calls. Tick `Booked`, and the counts narrow while the rates stay the same, with the hint shown.
- [ ] **Step 5:** Update the README (Phase 6 built) and **commit**. Message: `feat(web): search and filters wired through the url`.

---

## Phase 7: Polish

### Task 26: States, accessibility and responsiveness

**Files:**
- Modify: the components and page as needed.
- Modify: `web/e2e/smoke.spec.ts`. Add an axe scan. Install `@axe-core/playwright` in `web`.

**Requirements (NFR-5, NFR-6):**
- **Loading states.** Every widget has a skeleton (`aria-busy="true"`) while loading.
- **Error states.** Every widget has an error state with `Retry`, using `role="alert"`, which includes the API being down (Review Focus 4).
- **Offline.** While `Offline`, a banner reads `Live updates paused. Reconnecting…`. It isn't shown while `Reconnecting` (that's the normal back-off).
- **Status announcements.** A polite live region announces the connection status and `Replay restarted`.
- **Keyboard.** The tab order runs: search → replay control → filters (or the Filters button) → table expand buttons and sort headers → chart toggles → feed. Focus is visible on every control.
- **Narrow screens.** At 375 px wide there's no horizontal page scroll. Only the table scrolls sideways, with its Source column fixed.

- [ ] **Step 1: Write the failing tests.**
  - Unit tests: each widget renders its error state with Retry when its `Loadable` is `error`, and `Retry` calls `DashboardDataService.retry()`.
  - Extend `smoke.spec.ts` with an axe scan (`new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze()`) and assert no `serious` or `critical` violations.
  - Add a second test that sets the viewport to 375×812, asserts `document.documentElement.scrollWidth <= 375`, and checks that the `Filters` button opens a dialog.
- [ ] **Step 2:** Run the unit tests and `npm run e2e --prefix web` (with compose up). Expected: FAIL.
- [ ] **Step 3: Implement** the states and fixes until both pass.
- [ ] **Step 4:** Run everything: `npm test` (root) and `npm run e2e --prefix web`. Expected: all pass.
- [ ] **Step 5:** Update the README (Phase 7 built) and **commit**. Message: `feat(web): loading, error and offline states; accessibility fixes`.

---

## Phase 8: Deliverables

### Task 27: README decision summary, diagram export and final verification

**Files:**
- Create: `author-dev-docs/diagrams/export.mjs`. It reads `author-dev-docs/system-design-final-draft.md`, extracts the first ```` ```mermaid ```` block under `### 11.1`, writes `author-dev-docs/diagrams/architecture.tmp.mmd`, and runs `npx -y @mermaid-js/mermaid-cli -i <tmp> -o author-dev-docs/diagrams/architecture.png -w 2000`, then again with `-o …architecture.pdf`.
- Modify: `README.md`. Fill in every section of the decision summary from what was actually built: What I built, Key trade-offs (change "decided, not yet built" to built, or record any deviation), What I'd do differently with more time, What I intentionally left out (design §19), the AI corrections log, and Repository layout. The `/cost` table is filled in from figures the author supplies.
- Modify: `CLAUDE.md`. Its "Current state" and "Commands" sections now list the real commands: `docker compose up --build`, `npm test`, `npm run e2e --prefix web`, `npm run dev --prefix api` (with `DATA_DIR=../challenge-docs`), `npm start --prefix web`, and `node author-dev-docs/diagrams/export.mjs`.

- [ ] **Step 1:** Run `node author-dev-docs/diagrams/export.mjs`. Expected: `architecture.png` and `architecture.pdf` exist. Open the PNG and check that every node in design §11.1 is legible.
- [ ] **Step 2:** Run `npm audit --prefix api --omit=dev` and `npm audit --prefix web --omit=dev` (NFR-7). Expected: no high or critical findings. Record any accepted moderate findings in the README.
- [ ] **Step 3:** Clean-machine check: `docker compose down -v && docker compose build --no-cache && docker compose up -d`, then `npm run e2e --prefix web`. Expected: all pass. Read the latency readout in the dev console, and record the observed p95 against 1 s and 200 ms in the README (design §5.2).
- [ ] **Step 4:** Update the README and CLAUDE.md as listed above, and ask the author for the `/cost` totals for each session.
- [ ] **Step 5: Commit.** Message: `docs: decision summary, architecture diagram export, final commands`.
