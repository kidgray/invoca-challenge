# System Design Proposal: Architecture Review

**Reviewed:** `author-dev-docs/system-design-baseline-doc.txt` (the "baseline").
**Measured against:** the Build Candidate Prompt (the "brief"), `author-dev-docs/project-setup-instructions.txt`, and the three CSVs in `challenge-docs/`.
**Stance:** written as a software architect reviewing a design before implementation starts. Findings are ranked by impact on the submission, not by section order. Every recommendation comes with its reasoning, so each one can be accepted or rejected on its merits.

---

## 1. Verdict

**The baseline does not yet fulfil the brief.** It is a reasonable note about the tech stack, but it is not yet a system design. Five gaps matter most:

1. **It leaves out the brief's one mandatory requirement**, which is to show call outcomes by marketing source (C1).
2. **It commits to WebSockets and a 200 ms latency target without saying where live events come from.** The data is a static CSV. Without a replay mechanism, nothing on the dashboard will move (C2).
3. **It has no design for data correctness.** The brief calls the dataset "realistic and messy", and it is: it's an update log with late outcomes, re-sent events, calls with no campaign, and rows in the wrong order (C3).
4. **The API mirrors the three tables.** None of the endpoints serves a chart the dashboard needs (M3).
5. **Two of the three deliverables aren't planned:** the README decision summary and the architecture diagram (M7).

It also contains a passage carried over from another project ("Message Deletion"). The file is staged for a public repo that reviewers will read, so fix these before committing (C4).

### What the baseline gets right

- **TypeScript on both sides.** This lets the frontend and backend share DTO types and filter logic, which removes a whole class of contract bugs.
- **SQLite for the demo is the right choice.** It needs no operations work, ships inside the container, and is far more than enough for 5,000 calls. It still gives you real SQL and a real upsert for the ingestion rules in C3.
- **Demo choices are kept separate from production choices.** That's the right instinct. It just needs reasons attached (m2).
- **The RxJS argument is the strongest part of the framework rationale.** A live dashboard is a composition of streams: filter changes, pushed events, and HTTP refreshes. That's where Angular plus RxJS earns its place.
- **Putting authentication out of scope** is correct for this brief.
- **The core entities (Call, Campaign, Location) match the dataset.**

---

## 2. Requirements traceability

Status key: **Covered** = addressed adequately. **Partial** = mentioned but under-specified. **Missing** = not addressed.

| Source | Requirement | Baseline | Gap / note |
|---|---|---|---|
| Brief (**must**) | Show call outcomes by marketing source | **Missing** | Not listed anywhere. See C1. |
| Brief | Real-time call insights dashboard | **Partial** | A transport is chosen, but there is no event source and no event contract. See C2 and M2. |
| Brief | Show "which marketing sources bring in the calls that matter" | **Partial** | Stated in the summary. "Calls that matter" is never defined as a metric. See M6. |
| Brief (idea) | Call volume over time, last 7 days, hourly and daily views | **Missing** | Not listed. Also needs time semantics. See M5. |
| Brief (idea) | Live feed of recent calls with outcome | **Covered** | Listed as a functional requirement. |
| Brief (idea) | Filter by date range, marketing source, outcome | **Partial** | Listed, but the semantics are undefined: which timestamp the date range applies to, and whether "source" means channel or campaign. See M4 and M5. |
| Brief | "Data layer is up to you, but API access is great" | **Partial** | SQLite plus three GET endpoints, with no filtering or aggregation. See M3. |
| Brief | Use the mock data; "extend it however you like" | **Missing** | No ingestion rules and no replay. See C2 and C3. |
| Brief | "Other data in the dataset… potential for additional functionality" | **Missing** | Revenue, budget, repeat callers, duration and location are all unused. See §4 FR-5. |
| Brief | UI functional, not pixel-perfect | **Covered** | Implied by the choice of Angular Material. |
| Brief (deliverable) | Public repo you can run and demo | **Partial** | Docker is named, but the topology isn't, and run instructions go to an "AUTHOR_README". See M7 and m2. |
| Brief (deliverable) | README decision summary: what you built, trade-offs, what you'd do with more time, what you left out, `/cost` | **Missing** | See M7. |
| Brief (deliverable) | Architecture diagram: frontend, backend, data layer, external systems | **Missing** | A Mermaid ERD is planned, but an ERD is a different artefact. See M7 and §5. |
| Brief (scope) | "One or two real API endpoints, a frontend that reads from them, and enough data to see the charts move" | **Partial** | The endpoints exist but don't feed any chart, and "charts move" needs replay. |
| Brief (evaluation) | Testing, patterns, edge cases | **Partial** | "Jest (unit tests)" only. No strategy, and no edge cases identified. See M9. |
| Brief (evaluation) | Clarifying questions and scope decisions | **Missing** | No assumptions or open-questions section. See m6 and §7. |
| Setup instructions | Four code directories: `api`, `components`, `pages`, `services` | **Missing** | Not mapped in the design. See M8. |
| Setup instructions | Phased development | **Missing** | No phase plan. See §6. |
| Setup instructions | docker-compose runs on any machine | **Partial** | Named only. ARM hosts and native modules aren't considered. See m2. |

---

## 3. Findings

### Critical: these block the brief

#### C1. The mandatory requirement is missing

**Issue.** §4 lists the live feed and the filter as "functional requirements specified by Invoca". Neither is a requirement: both come from the brief's "Some ideas" list. The only "must" in the brief is *"It must show call outcomes (appointment booked, qualified lead, and so on) by marketing source."* That sentence doesn't appear in the baseline. Call volume over time, another idea from the same list, is also absent.

**Why it matters.** This is the first thing a reviewer will check. Labelling suggestions as requirements also weakens a signal the brief explicitly scores, "Do you know why you made the choices you made?" The ideas you adopt are your scope decisions, and the doc should present them as such.

**Recommendation.** Rewrite §4 and tag each item with its origin:

- **FR-1 (required by the brief): outcomes by marketing source.** For each source, show the number of calls and how they break down by outcome (booked, qualified lead, not qualified, missed, voicemail, pending). Also show booking rate and revenue, with drill-down from channel to campaign.
- **FR-2 (chosen from the ideas): call volume over time.** Cover the last 7 days relative to the dataset's "now", with hourly and daily granularity.
- **FR-3 (chosen): live feed of recent calls with outcome.** A row updates in place when a late outcome arrives.
- **FR-4 (chosen): filters for date range, marketing source and outcome.** They apply to every widget, not just the feed.
- **FR-5 (own addition; pick at most one or two): use the extra data.**
  - KPI header: calls, answer rate, booking rate, revenue, and estimated cost per booking.
  - Repeat-caller view: 2,040 distinct callers made the 5,000 calls, and 895 of them called more than once.

#### C2. Nothing produces real-time events

**Issue.** The baseline specifies WebSockets and a 200 ms target, but the data is a static CSV whose timestamps end on 2026-11-01. No component generates events.

**Why it matters.** The brief's scope guidance asks for "enough data to see the charts move". Without a replayer, the socket has nothing to send and the latency target can't be tested. The replay design is also where most of the interesting decisions in this project live: clock, ordering, idempotency and late data.

**Recommendation.** Add an ingestion and replay component to the design:

- **Simulated clock.** Make `REPLAY_START` (default something like `2026-10-29T12:00:00Z`, the start of the last full business day) and `REPLAY_SPEED` (for example 60×) configurable. Include the clock value as `asOf` in every API response, so the UI shows what time the data is current to.
- **Boot.** Load the CSVs and validate them. Sort the rows by `updated_at`, because file order is wrong for 13 calls. Bulk-apply every row with `updated_at ≤ REPLAY_START`.
- **Run.** Apply the remaining rows as the simulated clock reaches each `updated_at`. Each one goes through the same ingestion path that a production webhook or queue consumer would use.
- **Exhaustion.** The last row has `updated_at` 2026-11-01T13:33:15Z. When the replay reaches it, stop, loop, or switch to a synthetic generator (the brief says "extend it however you like"). Choose one and record the choice in the README.
- **Isolation.** Put the replayer behind a `CallEventSource` interface (a port). The demo implementation reads the CSV, and a production implementation could consume webhooks or a queue. This is also a concrete way to answer the review question "how would you adjust if…".

**Why speed matters.** Replayed at 1×, the data produces one event every 5.8 minutes (median), so a live demo would look frozen. At 60×, that's roughly one every 6 seconds, which is lively without being noisy.

#### C3. No design for data correctness

**Issue.** The baseline treats Call as a plain entity. `calls.csv` is actually an update log. I checked the following directly against the file:

| Fact | Count |
|---|---|
| Rows / distinct `call_id`s | 5,411 / 5,000 |
| Late outcome: the first row has no outcome, and a later row adds it 24–72 h after the call | 311 calls |
| Re-sent event: identical apart from `updated_at` | 85 calls |
| Calls whose rows appear out of `updated_at` order in the file | 13 |
| Calls that never get an outcome | 41 |
| Calls with no campaign (tracking numbers +1-555-0190 to 0199) | 144 ($15,138 booked revenue) |
| Rows with `updated_at` later than the last call start | 25 |

**Why it matters.** Each of these changes the numbers on screen. Counting rows instead of calls inflates volume by 8%. Dropping empty outcomes hides 41 calls. Treating the last three days' booking rate as final understates it. A reviewer doing the "code deep dive… edge cases" segment will very likely start here.

**Recommendation.** Put explicit ingestion rules in the design:

1. **Event log plus projection.** Append every row to `call_events` unchanged. Keep current state in `calls`, keyed by `call_id`.
2. **Order-independent apply.** Upsert only when the incoming `updated_at` is newer than the stored one. SQLite's `INSERT … ON CONFLICT(call_id) DO UPDATE … WHERE excluded.updated_at > calls.updated_at` does this in one statement. Late, early and out-of-order deliveries then all converge on the same state.
3. **Idempotency needs a content check, not just a timestamp check.** This one is easy to miss. A re-sent event has a *newer* `updated_at` and identical content, so a timestamp guard alone treats it as a change and broadcasts it, and the live feed flashes a call that didn't change. Hash the business fields (every field except `updated_at`). If the hash is unchanged, record the event and move the timestamp forward, but emit nothing.
4. **Pending is a first-class state.** An empty `outcome` means `pending` in both the API and the UI. Don't filter it out.
5. **Data maturity.** Outcomes can arrive up to 72 h after a call. Flag any period within 72 h of `asOf` as provisional, for example with a hatched bar segment and a footnote.
6. **Validate at the boundary.** Parse rows with a schema library such as zod. Count rejected rows and expose the count in the API's metadata, rather than dropping them silently. Assert that `marketing_channel` matches the campaign's channel. The check passes on this data, but it protects the joins if the data changes.

#### C4. Text carried over from other projects

**Issue.**
- §6: *"Message Deletion"* is listed as out of scope, but this domain has no messages.
- §5: *"Search bar on main page"*. Nothing in the design is searchable. This presumably means the filter bar.

**Why it matters.** The brief asks reviewers to judge whether you "made deliberate design decisions, or defaulted to the first thing that worked." Leftovers from a template signal the second, and they make reviewers doubt the parts of the doc that are sound.

**Recommendation.** Remove these passages and replace them with reasoning specific to the dashboard (see m1 and m4). Rename "search bar" to "filter bar".

---

### Major: likely to produce wrong or fragile results, or to draw review questions

#### M1. The 200 ms target is misattributed and measures the wrong thing

**Issues.**

- **Citation.** The 2014 MIT study (Potter, Wyble, Hagmann & McCourt, *"Detecting meaning in RSVP at 13 ms per picture"*) tested whether people could detect a named target in sequences of pictures shown for 13–80 ms each. The baseline's 13 ms claim reports it fairly. The study does not, however, establish 200 ms as a threshold for "full conscious reaction", and it says nothing about UI latency. Roughly 200 ms is closer to human simple reaction time, which is a different quantity.
- **Logic.** *"Any less latency than that will not be perceptible"* contradicts the study cited one line earlier, in which people perceived stimuli shown for 13 ms. Perceiving something is not the same as reacting to it. The usual figure in UX practice is about 100 ms for a response to *user input* to feel instantaneous (Nielsen's 0.1 s / 1 s / 10 s limits). Even that applies to input the user triggered, not to events pushed while they're looking elsewhere.
- **Relevance.** A marketing manager reallocating budget acts on hours to days of data, and the outcomes in this dataset arrive 24–72 h after the call. For this user, freshness and correctness matter far more than whether the push takes 200 ms or 1 s.
- **Measurability.** The target has no start point, end point, percentile or measurement method. In a local Docker setup almost any design will hit 200 ms, so the number tells a reviewer nothing.

**Recommendation.** Replace the paragraph with two statements:

- **Freshness SLO.** "p95 under 1 s from the server applying an event to an open dashboard rendering it." To measure it, the server stamps `emittedAt` on each event and the client logs the render delta. The reason for 1 s is that it keeps the dashboard feeling live, it's cheap to meet, and a tighter target adds no value to a decision made on daily data.
- **Data latency, stated honestly.** "Outcomes can lag the call by up to 72 h. The UI marks provisional periods."

Drop the neuroscience argument. It invites a challenge you don't need, and the product argument is stronger.

#### M2. The transport choice isn't justified, and there's no event contract

**Issue.** *"Because this is a real-time call insights dashboard, Web Sockets should be used"* is circular. Data in this app flows only from server to client.

| Option | Strengths | Costs |
|---|---|---|
| **Server-Sent Events (SSE)** | One-way push over plain HTTP. The browser's `EventSource` reconnects automatically and resends `Last-Event-ID`, so resync comes almost free. Works through ordinary proxies. Needs no server library. | No client-to-server messages, so a filter change means reconnecting with a new query string. Text only. |
| **WebSocket** (`ws` on the server, `rxjs/webSocket` on the client) | Two-way, so the client can send subscribe and filter messages. RxJS ships a `webSocket()` subject, and `retry({ delay })` gives backoff, so the Angular side is cheap. | You write the heartbeat, reconnect and resume logic yourself. |
| **Socket.IO** | Rooms, acknowledgements, fallbacks. | Uses its own protocol on top of WebSocket and needs its own client library. It's framework-agnostic, not a React advantage as §3 implies. |
| **Polling every few seconds** | Simplest option, and meets a 1–5 s freshness SLO. | Doesn't show off the real-time requirement, and wastes requests. |

**Recommendation.** SSE is the best fit for one-way push. Keeping WebSockets is defensible: it fits the RxJS argument, and it allows filter-scoped subscriptions without reconnecting. Either way, the reason belongs in the doc. Whichever you choose, define the contract:

```text
event: call.upserted
id: 1042                                  # monotonically increasing sequence number
data: {"v":1,"seq":1042,"emittedAt":"…","asOf":"…",
       "change":"created|outcome_resolved|updated","call":{…CallDto}}

event: clock.tick                         # every N s; keeps "as of" moving when no calls arrive
data: {"asOf":"…"}
```

The contract also needs to answer three questions:

- **Resync after reconnect.** The client sends the last `seq` it saw. The server replays missed events from `call_events`, or tells the client to refetch the snapshot if the gap is too large.
- **How pushed events update the aggregates.** The simplest correct approach: the client throttles (`auditTime(1000)`) and refetches the metrics endpoints. Aggregation logic then lives in one tested place. Pushing metric deltas from the server is a production optimisation, not a demo need.
- **How filters apply to the feed.** The client applies the same predicate to incoming events that the server applies to queries. Share that predicate in code; both sides are TypeScript.

#### M3. The API mirrors the tables instead of serving the dashboard

**Issue.** The baseline lists `GET /calls`, `GET /campaigns` and `GET /locations`, with no filtering, pagination, aggregation, versioning or error format. `GET /calls` either returns all 5,000 calls, leaving the browser to aggregate them, or returns only enough to fill the feed.

**Why it matters.** Aggregating in the browser means the deduplication, pending, timezone and maturity rules exist in two places, and it doesn't scale past a demo. A server-side metrics service is also the most testable piece of code in the system, which helps in the code deep dive.

**The fair counter-argument.** At 5,000 rows, shipping everything to the client and aggregating there is workable, and it makes live updates trivial. If you choose that, say it's a demo-only trade-off and explain what changes at production scale.

**Recommendation.** Stay close to the brief's "one or two real endpoints": two core metrics endpoints, plus a feed, reference data and the stream.

| Endpoint | Serves |
|---|---|
| `GET /api/v1/metrics/outcomes-by-source?from&to&groupBy=channel\|campaign&outcome&tz` | FR-1, plus the KPI totals |
| `GET /api/v1/metrics/volume?from&to&interval=hour\|day&tz&source&outcome` | FR-2 |
| `GET /api/v1/calls?from&to&source&outcome&limit&cursor` | FR-3 feed snapshot. Cursor-paginated on (`started_at` desc, `call_id`). |
| `GET /api/v1/meta` | Campaigns, channels, locations, the outcome enum, dataset bounds, `asOf`, data-quality counts |
| `GET /api/v1/stream` | SSE (or `/ws`) |
| `GET /healthz` | docker-compose healthcheck |

Conventions:

- `from` and `to` are ISO 8601 instants forming a half-open range `[from, to)`, applied to `started_at`.
- `tz` is an IANA zone name and controls bucketing.
- Validate query parameters at the edge and return `400` with an RFC 9457 `application/problem+json` body.
- Every response carries `asOf`.
- Use Express 5. It forwards rejected promises from `async` handlers to the error middleware, which removes a classic source of hung requests in Express 4.

#### M4. "Marketing source" is never defined

**Issue.** The data has two candidate dimensions. `marketing_channel` has 6 values and is always filled in. `campaign_id` has 12 values and is empty for 144 calls. Those 144 calls come in on tracking numbers +1-555-0190 to 0199, each of which takes calls from several channels (organic 63, direct 47, referral 22, paid search 12). So their campaign can't be inferred.

**Recommendation.** Define source as a hierarchy: channel, then campaign, with a "No campaign" bucket under each channel. The default view groups by channel, which gives 6 bars that are easy to read, and drills down to campaigns. Don't guess campaigns from tracking numbers. Dropping the 144 calls would remove $15,138 of booked revenue and misstate organic and direct performance in particular.

#### M5. Time semantics are unspecified

- **"Now" comes from the data, not the wall clock.** The last call starts at 2026-10-30T02:22:51Z, and the wall clock is in December 2026. A "last 7 days" filter anchored to the wall clock would show an empty dashboard. Anchor it to the simulated clock.
- **Bucketing timezone.** An hourly chart in UTC would show activity from about 11:00 to 03:00, because the offices span Eastern to Pacific time and calls happen 07:00–20:00 local time. Choose a dashboard timezone (an API `tz` parameter defaulting to the browser's zone, or a configured business zone) and document it.
- **DST.** The data falls entirely within US daylight saving time, which ends 2026-11-01, and `America/Phoenix` doesn't observe it. Use IANA zone conversion (`Intl`, Luxon or date-fns-tz), never fixed offsets.
- **Where bucketing happens.** SQLite has no IANA timezone support, so bucket in the TypeScript metrics service. That's cheap at 5,000 rows and easy to unit-test. If the production database is MySQL, `CONVERT_TZ` with named zones only works once the timezone tables are loaded, which is one more reason to write the choice down.
- **Partial day.** Only 9 calls fall on 2026-10-30. Mark that day as partial in the daily view, or end the view at 2026-10-29.
- **Weekly shape.** Sundays have about 25 calls against about 85 on an average day. That's normal, so don't flag it as an anomaly.

#### M6. No metric definitions and no statistical guardrails

**Issue.** The summary promises "insight as to the performance of their inbound calls and the most effective marketing sources" but defines no metrics.

**Recommendation.** Define them in the design doc, and repeat the definitions in the README:

| Metric | Definition | Note |
|---|---|---|
| Calls | Distinct `call_id` with `started_at` in range | Count calls, not rows |
| Answer rate | `answered` / calls | Unanswered calls are exactly `missed` + `voicemail` (1,055) |
| Booking rate | `booked` / calls with a known outcome | Show pending calls alongside it. Provisional within 72 h of `asOf`. |
| Qualified rate ("calls that matter") | (`booked` + `qualified_lead`) / calls with a known outcome | State this definition explicitly |
| Revenue | Sum of `revenue_usd` where `booked` | Only present on booked calls |
| Estimated cost per booking | `daily_budget_usd` × days in range / `booked` | **Budget, not actual spend.** Not applicable for $0 budgets (organic, direct) or "No campaign". |

**Statistical honesty.**
- Show the sample size `n` next to every rate.
- Consider a Wilson 95% interval, or hide a rate when `n` is below a minimum.
- The data analysis recorded in `CLAUDE.md` found that differences in booking and answer rate by agent, location, hour, weekday and week are indistinguishable from chance. Don't build leaderboards on those dimensions.

Reviewers score "product awareness", and a dashboard that ranks agents on noise leads a manager to wrong decisions.

#### M7. Two of the three deliverables aren't reflected

- **README decision summary.** The brief requires `README.md` to cover what you built, key trade-offs, what you'd do with more time, what you left out, and total AI spend from `/cost`. The baseline mentions only an "AUTHOR_README" with run instructions. Use one `README.md` for both: a second README splits the reviewer's attention, and the brief names the README specifically.
- **Architecture diagram.** The brief asks for a diagram of the frontend, backend, data layer and external systems, submitted separately. The planned Mermaid ERD is a data-model diagram and doesn't satisfy this. Plan both. A draft is in §5.
- **"Working with AI" review segment.** Reviewers will ask, for example, "Show us a place where the AI got something wrong." Keep a running log of AI mistakes you caught and how you verified the fix. It costs little to keep as you go and is hard to reconstruct afterwards.

#### M8. The required repo structure and the phased process aren't in the design

**Issue.** The setup instructions require four code directories (`api`, `components`, `pages`, `services`) and phased development. The design maps neither. There's also a real tension in the structure:

- The Angular CLI expects one source root (`src/app/…` by default). With four top-level siblings, frontend and backend code share the repo root.
- `services` is ambiguous: Angular injectables or backend domain services.

**Recommendation.** Decide the mapping and write it down, for example:

```text
api/          Express backend: routes, ingestion and replay, repositories, metrics, stream. Includes its own tests.
pages/        Angular routed pages. pages/dashboard/ holds .ts, .html, .scss and .spec.ts.
components/   Angular presentational components (outcomes-by-source chart, volume chart, live feed,
              filter bar, KPI tiles). Each has .ts and .spec.ts.
services/     Angular injectables (API client, live-stream client, filter state). Each has .ts and .spec.ts.
```

Configure `angular.json` and the tsconfig `paths` to match. Backend domain services stay under `api/`. Decide where the shared DTOs and filter predicate live, for example `api/src/contracts`, imported by the frontend through a path alias. A short ADR is a good place to record the mapping, because a reviewer will probably ask about it.

#### M9. The testing strategy is a tool name, not a strategy

**Issue.** The baseline says "Jest (unit tests)" and nothing else.

- **Runner.** New Angular CLI projects default to **Vitest** as the unit test runner, and Karma is still supported. Jest isn't the CLI's default path. Using Vitest on both frontend and backend gives one runner and one assertion API. If you keep Jest, say why.
- **Strategy.** Put the most testing effort where the risk is:
  - **Unit tests** for the ingestion rules and metric calculations.
  - **API tests** (supertest) for validation and contracts.
  - **Component tests** for in-place feed updates and the pending state.
  - **One Playwright smoke test:** `docker compose up`, the dashboard renders, and the feed receives an event.
- **Edge cases to cover with small hand-written CSV fixtures:**
  - Deduplication keeps the newest `updated_at`, whatever the file order.
  - A re-sent identical event changes nothing and broadcasts nothing.
  - A late outcome moves a call from pending to booked and changes the aggregates.
  - A row with `updated_at` later than the clock is not visible.
  - Pending calls count toward volume but not toward rate denominators.
  - "No campaign" calls group under their channel.
  - Hourly buckets come out right across timezones, including Phoenix, and the partial last day is handled.
  - Invalid query parameters return `400` with problem+json.
  - Reconnecting resyncs the feed without duplicate rows.
  - **Property test:** any permutation of the event log produces the same final state.

---

### Minor: polish and credibility

#### m1. The framework rationale argues on criteria this app doesn't need

- **SSR and SEO (Next.js vs "Angular Universal") don't apply.** This is an internal dashboard that would sit behind a login, so search engines never see it. Plan client-side rendering only. SSR would also complicate browser-only APIs such as `EventSource` and `WebSocket` during the server render.
- **"Angular Universal" is the old name.** SSR now ships as `@angular/ssr`.
- **Reactive Forms is a weak argument here.** The dashboard has one filter bar.
- **HttpClient's auth-token handling is irrelevant** because authentication is out of scope. Its retry support is relevant; keep that point.
- **"Vite" isn't a stack choice in Angular.** The CLI's application builder compiles with esbuild and uses Vite only as its development server, which "currently cannot be directly configured". Listing Vite as a choice suggests otherwise. Write "Angular CLI (esbuild)" instead.
- **Modern Angular is missing from the argument.** Since v21, new apps use signals for view state and zoneless change detection by default, with `toSignal` bridging RxJS streams into signals. One sentence on how state flows (RxJS for streams, signals for view state) is a stronger argument than forms.
- **No charting library is chosen, and charts are the core deliverable.** Angular Material has no charts. Pick one and justify it, for example ngx-echarts (Apache ECharts) for time series and stacked bars, or ng2-charts (Chart.js) for simplicity.
- **Give the honest reason.** If Angular is what you're most productive in within a 2–3 day timebox, say so and lead with it. Reviewers accept that reason, and it's a legitimate trade-off.
- **Version.** Record the Angular version that `ng new` actually installs, so the doc matches `package.json`.

#### m2. The database and deployment section

- **The wording contradicts itself.** §1 says SQLite will be used. §2 says the database "will not be necessary for this demo", meaning MySQL. Reword it as "Demo: SQLite. Production: X, because Y."
- **MySQL and AWS for production have no reasons attached.** Justify them or drop them. At production scale, the interesting decision is not MySQL versus Postgres. It is:
  1. A transactional store for current call state, paired with pre-aggregated rollups or an analytics store for dashboard queries.
  2. Fanning push events out across API instances, through Redis pub/sub or a managed WebSocket service.
  3. Tenant isolation once authentication is back in scope.

  One paragraph on those three is worth more than naming products.
- **Container topology.** Run two services:
  - `api`: Node, multi-stage build, non-root user, `/healthz` healthcheck.
  - `web`: an Angular production build served by nginx, which also proxies `/api` and `/api/v1/stream` to `api`. Keeping everything on one origin removes the need for CORS.

  Seed SQLite from the CSVs at container start. Seeding is deterministic and idempotent, so the container doesn't need a volume.
- **Native modules.** If you use `better-sqlite3`, it's a native module. Build it inside the image and add `node_modules` to `.dockerignore`. Development happens on Windows, the container runs Linux, and a reviewer on an ARM Mac needs an ARM build.

#### m3. The non-functional requirements are mostly UI requirements

- The sticky filter bar and responsive layout are UI requirements, and the README item is a documentation requirement. Keep them, but move them to the right section.
- Add real non-functional requirements:
  - **Freshness SLO** (M1).
  - **Correctness:** ingestion is idempotent and independent of order.
  - **Resilience:** the stream reconnects with backoff and resyncs, and the UI shows a "reconnecting" or stale state.
  - **Portability:** `docker compose up` works on x86 and ARM with nothing installed on the host except Docker.
  - **Accessibility:** WCAG 2.2 AA. Colour must not be the only carrier of outcome meaning, and chart data should also be available as a table.
  - **Security basics:** validate every query parameter. Never commit secrets; the Claude API key from the shared folder must stay out of the public repo.
  - **Observability:** structured logs and `/healthz`.
- **Responsiveness priorities.** Marketing managers will mostly use this on a desktop. On narrow screens, collapse the sticky filter bar into a button. A full sticky bar can take up a large share of a phone's screen.

#### m4. The out-of-scope list should answer the questions reviewers will actually ask

Replace "Message Deletion" with these items, each with a one-line reason:

- Authentication and multi-tenancy.
- Call recordings, transcripts and AI-derived signals. That's the core of conversation intelligence, but the dataset has none of it, so saying so out loud shows product awareness.
- Editing or annotating calls.
- Alerting and notifications.
- Real ad-spend integrations. Budget is used as a labelled proxy.
- Horizontal scaling of the push channel.
- Persistence across restarts. The data is reseeded from the CSVs each time.
- Internationalisation and currency handling.

#### m5. The core entities have no attributes or relationships

Add `CallEvent`, the attributes of each entity, cardinalities, and the nullable `campaign_id` foreign key. A draft ERD is in §5.

#### m6. No section on assumptions or open questions

The brief says *"Asking clarifying questions before you start is genuinely part of how we evaluate this."* Add a section; a starting list is in §7. Even if the kickoff call is past, documented assumptions show the same judgment.

#### m7. Wording

- "i.e. Socket.io" should be "e.g.", since it's an example, not a restatement.
- "Web Sockets" should be "WebSocket" or "WebSockets".
- "React's Next.js framework": Next.js is Vercel's framework built on React, not part of React.
- "Honestly, this was my biggest reason": lead with your strongest reason instead of announcing it in the middle.

---

## 4. Proposed functional scope (replaces baseline §4)

| ID | Requirement | Origin | Priority |
|---|---|---|---|
| FR-1 | Outcomes by marketing source: channel with drill-down to campaign, outcome breakdown including pending, booking rate, revenue, `n` | Brief (**must**) | P0 |
| FR-2 | Call volume over time, last 7 days from `asOf`, hourly and daily, in the dashboard timezone; partial and provisional periods marked | Brief (idea) | P0 |
| FR-3 | Live feed of recent calls with outcome; rows update in place when a late outcome arrives | Brief (idea) | P0 |
| FR-4 | Filters for date range, source and outcome, applied to every widget | Brief (idea) | P1 |
| FR-5 | KPI header: calls, answer rate, booking rate, revenue, estimated cost per booking (labelled as estimate) | Own addition | P1 |
| FR-6 | Repeat versus first-time callers by source | Own addition | Stretch |

---

## 5. Proposed target architecture (draft)

### 5.1 Component view

This doubles as a starting point for the architecture-diagram deliverable.

```mermaid
flowchart LR
  subgraph EXT["External systems (simulated in the demo)"]
    CSV[("CSV files<br/>calls, campaigns, locations")]
    PROD["Production: call-tracking webhooks or queue"]
  end

  subgraph API["api: Node.js + Express 5, TypeScript"]
    SRC["CallEventSource port<br/>CsvReplaySource + sim clock"]
    ING["Ingestion service<br/>validate, order-safe upsert, content hash"]
    REPO["Repositories"]
    MET["Metrics service<br/>rates, buckets, timezones"]
    REST["REST /api/v1"]
    STREAM["Stream endpoint<br/>SSE or WebSocket"]
  end

  subgraph DATA["Data layer"]
    DB[("SQLite<br/>call_events, calls,<br/>campaigns, locations")]
  end

  subgraph WEB["web: Angular SPA served by nginx"]
    SVC["services/<br/>ApiService, LiveStreamService, FilterState"]
    PAGE["pages/dashboard"]
    CMP["components/<br/>charts, KPI tiles, live feed, filter bar"]
  end

  CSV --> SRC
  PROD -. future .-> SRC
  SRC --> ING --> REPO --> DB
  ING -- "call.upserted" --> STREAM
  MET --> REPO
  REST --> MET
  REST --> REPO
  SVC -- "HTTP GET" --> REST
  STREAM -- "push" --> SVC
  SVC --> PAGE --> CMP
```

### 5.2 Data model

```mermaid
erDiagram
  CAMPAIGN ||--o{ CALL : "attributed to (nullable)"
  LOCATION ||--o{ CALL : "handled at"
  CALL ||--|{ CALL_EVENT : "history of"

  CAMPAIGN {
    string campaign_id PK
    string name
    string channel
    decimal daily_budget_usd "budget, not spend"
  }
  LOCATION {
    string location_id PK
    string name
    string timezone "IANA"
  }
  CALL {
    string call_id PK
    datetime started_at "UTC"
    datetime ended_at "UTC"
    int duration_seconds
    string caller_number_hash
    string tracking_number
    string campaign_id FK "nullable"
    string marketing_channel "always set"
    string location_id FK
    boolean answered
    string outcome "nullable = pending"
    decimal revenue_usd "booked only"
    string agent_id "nullable"
    datetime updated_at "latest applied"
    string content_hash "idempotency"
  }
  CALL_EVENT {
    int seq PK "stream cursor"
    string call_id FK
    datetime updated_at
    string content_hash
    boolean changed_state
    text payload "raw row"
  }
```

### 5.3 How a late outcome flows through the system

```mermaid
sequenceDiagram
  participant R as CsvReplaySource (sim clock)
  participant I as Ingestion service
  participant DB as SQLite
  participant S as Stream endpoint
  participant B as Browser (Angular)
  R->>I: row for call X, outcome=booked, updated_at = call end + 48 h
  I->>DB: append to call_events
  I->>DB: upsert calls WHERE incoming updated_at is newer
  I->>I: content hash changed? yes
  I->>S: call.upserted {change: outcome_resolved, seq}
  S-->>B: event (id = seq)
  B->>B: update feed row in place (pending to booked)
  B->>B: auditTime(1 s), then refetch /metrics/*
```

---

## 6. Suggested phase plan

The phases are ordered so the mandatory requirement works end to end by phase 3. A slip later in the schedule then costs polish, not the core requirement.

| Phase | Scope | Done when |
|---|---|---|
| 0 | Skeleton: the four directories, a TypeScript config, the test runner, `docker compose up` serving a page that calls `/healthz` | One command starts both services on a clean machine |
| 1 | Ingestion and data model: CSV loader, validation, `call_events` and `calls`, order-safe and idempotent upsert, sim clock (no replay yet) | Every C3 edge case has a passing test |
| 2 | Metrics service, `GET /metrics/outcomes-by-source`, `GET /meta` | API tests cover filters, pending handling, validation errors |
| 3 | Dashboard page: outcomes-by-source chart, KPI tiles, filter bar | **FR-1 works end to end against real data** |
| 4 | Volume over time: hourly and daily, timezone, partial and provisional marking | Timezone and DST tests pass, including Phoenix |
| 5 | Real time: replayer, stream endpoint, live feed, throttled metric refresh, reconnect and resync | Charts and feed visibly move; reconnecting causes no duplicates |
| 6 | Polish: accessibility, responsive layout, empty, loading and error states | Accessibility checklist passes; smoke test is green |
| 7 | Deliverables: README decision summary, architecture diagram, `/cost` total | Brief deliverables checklist complete |

---

## 7. Open questions and assumptions to record

If an item wasn't raised at kickoff, record it as an explicit assumption in the README:

1. **Marketing source:** channel, with drill-down to campaign? (Assumption: yes, with a "No campaign" bucket.)
2. **Dashboard timezone** for hourly and daily views. (Assumption: the browser's timezone, selectable.)
3. **What "real-time" means for the demo:** replaying the dataset at a configurable speed, and then what happens when it runs out (stop, loop, or synthetic generation)?
4. **Booking-rate denominator:** exclude pending calls? (Assumption: yes, with pending shown alongside.)
5. **Spend:** is budget × days acceptable as a labelled estimate of spend?
6. **Agent and location views:** include them at all, given the differences are statistically indistinguishable from chance? (Assumption: leave them out, or show them only with confidence intervals.)

---

## 8. Recommended next step

Revise the baseline into a v2 that resolves C1–C4 and M1–M7 before scaffolding. Record the four decisions most likely to be challenged in review as short ADRs:

- Transport: SSE or WebSocket.
- The definition of "marketing source".
- Timezone handling.
- Server-side or client-side aggregation.

Each ADR is a few lines, and together they cover most of the review's "clarity of thinking" and "adaptability" segments.

---

## Appendix A: Data facts checked for this review

Computed directly from `challenge-docs/calls.csv`:

| Measure | Value |
|---|---|
| Rows / distinct calls | 5,411 / 5,000 |
| First / last `started_at` | 2026-09-01T00:39:12Z / 2026-10-30T02:22:51Z |
| Latest `updated_at` | 2026-11-01T13:33:15Z (25 rows fall after the last `started_at`) |
| Final outcomes | not qualified 1,620 · booked 1,204 · qualified lead 1,080 · missed 686 · voicemail 369 · pending 41 |
| Calls with several rows | 311 late outcomes, 85 re-sends, 0 other |
| Calls with rows out of order in the file | 13 |
| No-campaign calls | 144 (organic 63, direct 47, referral 22, paid search 12), $15,138 booked revenue |
| Total booked revenue | $432,894 |
| Distinct callers / callers with more than one call | 2,040 / 895 (most calls from one caller: 15) |
| Event rate (by `updated_at`) | mean 87/day, peak 22/hour, peak 3/minute, median gap 346 s |
| Calls on 2026-10-30 (partial day) | 9 |

The event rate supports M1: at its busiest the real data produces 3 events a minute, so the latency budget is not the engineering problem here.

## Appendix B: Sources

- Potter, Wyble, Hagmann & McCourt (2014), *Detecting meaning in RSVP at 13 ms per picture*, Attention, Perception, & Psychophysics: <https://pubmed.ncbi.nlm.nih.gov/24374558/>. MIT News coverage: <https://news.mit.edu/2014/in-the-blink-of-an-eye-0116>
- Nielsen Norman Group, *Response Times: The 3 Important Limits*: <https://www.nngroup.com/articles/response-times-3-important-limits/>
- Angular docs, testing (Vitest is the default runner for new CLI projects): <https://angular.dev/guide/testing>
- Angular docs, build system (esbuild builder, Vite used only as the dev server): <https://angular.dev/tools/cli/build-system-migration>
- Angular docs, zoneless (default in v21+): <https://angular.dev/guide/zoneless>
- Angular docs, SSR (`@angular/ssr`): <https://angular.dev/guide/ssr>
- RxJS, `rxjs/webSocket` export: <https://rxjs.dev/guide/importing>
- Express 5 migration guide (rejected promises forwarded to error handlers): <https://expressjs.com/en/guide/migrating-5/>
