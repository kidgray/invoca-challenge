# Call Insights Dashboard

A real-time call insights dashboard for a marketing manager. Its core purpose is to show **call outcomes by marketing source**: which channels and campaigns bring in booked appointments and qualified leads, and which bring in calls that don't convert.

> **Status: built.** The dashboard, the API and the tests are finished, and the whole stack runs with `docker compose up --build`.

---

## Running locally

Prerequisite: Docker (with Compose). Nothing else needs to be installed.

```bash
docker compose up --build
```

Then open <http://localhost:8080>. nginx serves the web app and proxies `/api/` and the WebSocket to the API container.

### Smoke test

The Playwright suite (`web/e2e/smoke.spec.ts`, 7 tests) drives the running stack in Chromium. The first test restarts the replay, then checks that the table renders, the connection goes `Live`, a new feed entry arrives, and `RELOAD DATA SET` restarts the replay. Because it restarts the replay itself, it passes against a stack that has been running for a long time. Reload is global, so **running the suite resets the replay in every open dashboard**. The other six tests run an axe-core accessibility scan, check the layout at 375, 1024 and 1440 px, and check that the rate info button opens its tooltip from the keyboard. With the compose stack up:

```bash
npm ci --prefix web                # once: installs web dependencies
npm run e2e:install --prefix web   # once: downloads Chromium
npm run e2e --prefix web
```

### Unit and integration tests

```bash
npm test                              # both suites (api, then web)
npm test --prefix api                 # Vitest, 177 tests
npm test --prefix web -- --watch=false  # Angular's Vitest runner, 279 tests
```

### Development servers

```bash
DATA_DIR=../challenge-docs npm run dev --prefix api   # API on :3000
npm start --prefix web                                # Angular dev server on :4200, proxies /api to :3000
```

### Architecture diagram

```bash
node author-dev-docs/diagrams/export.mjs   # re-exports architecture.png and .pdf from design section 11.1
```

---

## Decision summary

### What I built

A real-time call insights dashboard for a marketing manager, over a replay of `calls.csv`.

- **Outcomes by marketing source** (the brief's required feature): an expandable, sortable table. Each channel row opens into its campaigns, with a "No campaign" row where calls have none. Each row shows counts per outcome, booking, qualified and answer rates with a 95% interval, revenue and estimated budget per booking.
- **KPI header** with the same totals: calls, answer rate, booking rate, revenue and estimated budget per booking.
- **Call volume over time:** a stacked chart by outcome, hourly or daily, with provisional and partial buckets marked and a "View as table" toggle.
- **Live activity feed:** new calls and late outcomes as they arrive over a WebSocket, newest first, with a visible connection state (`Live`, `Reconnecting`, `Offline`).
- **Filters and search:** date range (7, 30, 60 days or custom), source (channel to campaign), outcome, timezone, and a search bar over campaign, channel and location names, tracking numbers and call IDs. The selection is kept in the page URL.
- **Replay controls:** the status text shows how far the replay has got, and **RELOAD DATA SET** restarts it.
- **Loading, error and offline states** for every widget, a layout that works from 375 px to desktop widths, and an axe-core accessibility check in the end-to-end suite.
- **API:** an Express service on in-memory SQLite. It ingests the CSVs idempotently, serves `/api/v1/metrics/outcomes-by-source`, `/metrics/volume`, `/activity`, `/meta` and `POST /replay/reload`, and pushes changes over `/api/v1/ws`. Errors use RFC 9457 problem+json.
- **Tests:** 177 API tests, 279 web tests and 7 end-to-end tests, all passing. `npm audit --omit=dev` reports 0 vulnerabilities for both packages.

The design reviews that came first are in [`author-dev-docs/system-design-proposal-analysis.md`](author-dev-docs/system-design-proposal-analysis.md) and the final design is [`author-dev-docs/system-design-final-draft.md`](author-dev-docs/system-design-final-draft.md), whose decision log maps every review finding to what was decided. The architecture diagram is exported to `author-dev-docs/diagrams/architecture.png` and `architecture.pdf`.

### Key trade-offs

Decisions are recorded here. The full reasoning is in `author-dev-docs/system-design-final-draft.md`.

**Scope: one required feature, four chosen ones.** The brief's only hard requirement is call outcomes by marketing source. I also chose to build:
- call volume over time (last 7 days, hourly and daily);
- a live feed of recent calls;
- filters for date range, source and outcome;
- a KPI header.

A repeat-caller view was a stretch goal and wasn't built.

**Live data is a replay of the dataset, which stops at the end, with a RELOAD DATA SET button.** The data is a static CSV, so the backend replays it on a simulated clock at 60× speed, starting from the last full business day. When the data runs out, the replay stops rather than looping or inventing new calls. That way every number on screen comes from the real dataset.

The **RELOAD DATA SET** button in the top-right corner restarts the replay from the beginning. I added it so a demonstration of the app can run smoothly at any time once the app is running, without restarting containers or waiting for a loop to come round. Next to the button, the dashboard shows whether the replay is still running and what time the data is current to.

The trade-off is that the reload is a shared, unauthenticated action: pressing it resets the data for every open dashboard. That's acceptable for a local demo. In production this control wouldn't exist, or would be restricted to admins.

*Status: built. The replay engine, the status text with the connection state, and the reload button all work end to end.*

**Recent data is shown but flagged as provisional.** Outcomes can arrive up to 72 hours after a call, and only on answered calls, so recent booking rates read low. Over the last 3 days of the dataset, the rate is 23.1% as of "now" and 24.5% once every outcome has arrived. Rather than hiding the last 3 days, or showing them without comment, the dashboard includes them and marks them as provisional. *Status: built in the API, the KPI header and the source table, and in the volume chart, where provisional bars are hatched.*

**Latency: a 1-second freshness target instead of 200 ms.** The original design targeted 200 ms, based on a misreading of a perception study. The commitment is now that 95% of pushed events render within 1 second of the server applying them. That's measurable, and it fits a user who acts on days of data. The 200 ms figure is kept as a design note, and the observed latency is reported against both. *Status: built. Each surface (feed, table, chart) times an event from the server's `emittedAt` stamp until it has drawn it, and the dev build logs the p95 every 30 s. The overall p95 (all surfaces together) was **802 ms**, under the 1 s target and above the 200 ms design note. It was measured on a development build on one machine, over about 3 minutes of replay at 60× with one browser open. It is a local figure, not a network one.*

**Transport: WebSocket rather than Server-Sent Events.** SSE would have been less code for a feed that only flows from server to client. I chose WebSocket because it fits the RxJS-based frontend and leaves room for two-way features. The cost is that heartbeat, reconnect and resume-after-reconnect logic have to be built and tested rather than coming free with the browser. *Status: built and unit-tested (reconnect with backoff, resume after a gap). The Playwright smoke test covers the live path through nginx: going Live, a live feed update and a reload.*

**Numbers are calculated on the server.** Two metrics endpoints serve the charts and the KPI header, and all the data rules (deduplication, pending outcomes, the provisional window, timezones) live in one tested service on the server. Shipping every call to the browser would have meant fewer endpoints, but it would have spread those rules across two places and wouldn't scale beyond the demo. *Status: built. The same selection function (in `api/src/contracts/`) filters on the server and decides in the browser whether a live event matches.*

**The live feed shows activity, not just new calls.** Late outcomes arrive on calls that are 1–3 days old. In a list sorted by call time, a call turning into a booking would happen off-screen. So the feed lists the newest activity first, and an outcome arriving gets its own entry ("Call from 2 days ago → booked, $450"). I chose this because it costs little and gives users clear, up-to-date information. The cost is that one call can appear twice, so the two kinds of entry are worded and styled differently: a new call reads "New call · source · location · duration · outcome", and an outcome arrival reads "Outcome arrived · call from 2 days ago → booked" with a left accent. The wording carries the difference; the accent only reinforces it. *Status: built.*

**"Marketing source" means channel, drilling down to campaign.** The 6 channels are shown first, and each one expands to show its campaigns. Calls without a campaign stay under their channel as "No campaign" rather than being dropped or guessed at. *Status: built in the UI as an expandable table.*

**Booking rate is booked ÷ calls with a known outcome.** I chose this definition because it gives the most accurate basis for financial decisions:
- Calls nobody answered still count against the source that produced them. A paid source pays for those calls too.
- Of the definitions that count every call, it's the one least distorted by late outcomes. Over the last 3 days it reads 1.4 points low, against 3.0 for booked ÷ all calls.
- It uses the same base as the estimated budget per booking.

Calls still waiting for an outcome are shown in their own column rather than counted as failures. *Status: built in the API.*

**Search narrows everything, just like a filter.** The sticky search bar matches campaign, channel and location names, tracking numbers and call IDs, and narrows every part of the screen: table, KPIs, chart and feed. Filters and search are kept in the page URL, so a filtered view can be shared or bookmarked. I chose this over a search that only hides rows, because that would leave the screen showing two different selections at once. *Status: built. Typing updates the URL 300 ms after you stop (replacing the history entry), back and forward restore the text, and a selection that matches nothing shows "No calls match these filters" with a Clear filters button. Below 1024 px the sidebar becomes a Filters button, with the active count, that opens a drawer.*

**The outcome filter doesn't change rates.** Filtering to "booked" narrows the counts, the volume chart and the feed. But computing booking rate over only booked calls would always give 100%. So rates and budget per booking are always calculated over every outcome in the selected dates and sources, and the dashboard says so while an outcome filter is active. *Status: built. The KPI header shows "Rates include all outcomes" while any outcome is ticked.*

**Every rate shows its sample size and a 95% interval.** Over a 7-day window, some campaigns have only 15–30 calls. At that size, a 25% booking rate could plausibly be anywhere from about 11% to 47%. Rates based on fewer than 30 calls are greyed and labelled "low sample". Agent and location breakdowns are left out, because the differences between agents or locations in this data are statistically indistinguishable from chance. *Status: intervals and the low-sample flag built in the API and shown in the UI.*

**Angular, chosen for delivery speed.** I chose Angular mainly because it's the framework I build in fastest and most reliably, and a working, tested submission in 2–3 days depends on that. It also suits a live dashboard: RxJS composes the WebSocket, filter changes and refreshes as streams. Charts use Apache ECharts (ngx-echarts) because it handles the hatched "provisional" bars and interval whiskers without extra plugins. *Status: built for the volume chart; only the bar chart, grid, tooltip, legend, mark-area, aria and canvas parts of ECharts are bundled. Bundled eagerly, the chart took the initial bundle to 1.57 MB, so the chart is lazy-loaded with `@defer (on idle)`, behind a skeleton. It now loads in its own 555 kB chunk after first paint, and the initial bundle is 1.03 MB against a build budget of 1.05 MB (warning) and 1.15 MB (error).*

**On narrow screens the table drops columns and the top bar wraps.** Thirteen columns don't fit a phone. Below 600 px the source table shows only Source, Calls, Booking rate and Revenue. From 600 px up every column shows, and where they don't fit the table scrolls sideways inside its own box with the Source column fixed (in the default 7-day view all 13 columns fit at 1440 px; a longer range, with its larger counts, or an expanded campaign with a long name can make the table scroll inside its box). Below about 600 px the top bar wraps to two rows (search on top; status, RELOAD DATA SET and Filters below), and below 480 px the Filters button is icon-only with its accessible name kept. The cost is that the other outcome counts are hidden on phones. *Status: built.*

**nginx bounds how long it waits for the API.** The proxy gives up connecting to the API after 3 seconds, so a stopped API produces error states with Retry within seconds. Without it nginx waits 60 seconds by default and the widgets would spin. *Status: built (`web/nginx.conf`).*

**Testing follows risk.** Vitest runs the tests in both apps, which is the Angular CLI's default. Most tests target ingestion and metrics, because that's where wrong numbers would come from. These include a property test that replaying the data in any order gives the same result. A small Playwright suite covers what unit tests can't reach: the live WebSocket through nginx, an accessibility scan, and the layout at three widths, including that all 13 table columns fit at 1440 px. A full browser test suite didn't fit the timebox. *Status: built (`web/e2e/smoke.spec.ts`, 7 tests); it needs the compose stack running.*

**Charts use the viewer's timezone, with a selector.** Calls are stored in UTC, and the offices span five US timezones. The hourly and daily charts default to the browser's timezone, which is how a manager thinks about "today", and a selector offers the office zones plus UTC. A fixed company timezone would have been simpler, but wrong for anyone elsewhere. *Status: built in the filters panel and the drawer; the choice is kept in the URL.*

**The volume chart stacks calls by outcome.** It shows the last 7 days daily or hourly in the selected timezone, with one stacked series per outcome plus pending. Provisional buckets are hatched, with a caption under the chart explaining the hatching, and a bucket that ends after "now" is shaded and labelled "partial". A "View as table" toggle shows the same numbers as a table, which is also the accessible alternative to the canvas. The outcome colours come from one set of CSS custom properties in `styles.scss`, shared with the table legend. Light-mode check with the dataviz palette validator: the grey used for pending fails its chroma floor on purpose (grey means "not known yet"), and yellow and grey were under 3:1 contrast against white until they were darkened (see the states and accessibility entry below), so the legend and the table view still carry the meaning. *Status: built. The chart refreshes quietly on live changes and reloads on an interval switch, through the same loader as the table.*

**Every widget has a loading, an error and an offline state, and the page works on any screen.** On first load, each widget shows a skeleton (`aria-busy`). After that, the KPI tiles, the table and the chart stay mounted while a filter, search, timezone or interval change reloads them: the previous numbers dim and are marked `aria-busy`, so the layout doesn't jump and the table keeps its expanded channels and sort. A failed reload replaces them with the error state, because stale numbers must not look current. If a request fails, or the API is down, it shows an alert with a Retry button that names the widget. While the connection is `Offline` a banner reads "Live updates paused. Reconnecting…", and a polite live region announces connection changes and "Replay restarted". The layout never scrolls the page sideways at 375, 1024 or 1440 px: the KPI tiles wrap, and the table scrolls inside its own box with the Source column fixed. Tab order follows the page structure (search, replay control, filters, table, chart toggles, feed), with no positive `tabindex`. Rate cells are compact (value and interval bar, then `n` and the `low sample` / `provisional` labels) and aren't tab stops; the "outcomes can arrive up to 72 hours after a call" explanation sits behind one info button above the table and on each rate tile, so it works by keyboard and touch. Two outcome colours were darkened to reach 3:1 against white (WCAG 1.4.11): not qualified `#f2a600` to `#c68800` and pending `#9c9c9c` to `#949494`. The cost is that missed and not qualified are closer for red-green colour blindness (deuteranopia delta-E 5.1, below the validator's 8 target); outcomes are always labelled in the legend and table, so colour isn't the only signal. An axe-core scan (WCAG 2.0 to 2.2 A and AA) runs in the Playwright smoke test and fails on serious or critical violations. *Status: built.*

### What I'd do differently with more time

- **Persistent store.** Move from in-memory SQLite to PostgreSQL, which has native timezone support and suits materialized rollups (design §17).
- **Request timeouts.** Give the client a timeout for an API that hangs instead of going down. A down API already shows error states, but a hung one would leave widgets loading.
- **Bound the message buffer.** The client buffers WebSocket messages until its first snapshot is ready, and that buffer has no cap.
- **Latency dashboard.** Replace the dev-console readout with a per-surface latency view.
- **More table headroom.** The 13-column table fits at 1440 px with about 1 px to spare. A small change to column widths would make that safer.
- **Dark theme.** The colours are tuned for light mode only.
- **Feed tab stop.** Remove the feed list from the tab order when it doesn't scroll.
- **Debounce-window tests.** Add tests for search and URL changes that race inside the 300 ms debounce.

### What I intentionally left out

From design §19:

- Authentication, authorization and multi-tenancy. This is a single-user local demo, and design §17 describes the production approach.
- Call recordings, transcripts and AI-derived conversation signals. The dataset has none.
- Editing or annotating calls. The dashboard is read-only apart from the demo reload.
- Alerts and notifications, which need thresholds and delivery channels the brief doesn't specify.
- Real ad-spend integrations. Budget is used as a labelled proxy.
- Agent, location, hour-of-day and weekday breakdowns, because the differences are statistically indistinguishable from chance in this data.
- Generating synthetic calls after the replay ends. It would dilute the real patterns, and RELOAD DATA SET covers demos.
- Horizontal scaling of the WebSocket fan-out. One instance is enough here.
- Persistence across restarts: data is reseeded from the CSVs on boot and on reload.
- Server-side rendering, internationalisation and multiple currencies.

### Total AI spend

From `/cost`:

| Measure | Value |
|---|---|
| Total cost | $132.05 |
| Time elapsed | about 3 h 16 min when the final whole-branch review began (the final figure wasn't recorded) |

The total covers the whole project: design review, final design, implementation plan, build, reviews, the final review's fixes and the polish that followed.

### How I used AI

Claude Code is used throughout, under human review. Representative prompts are collected in [`author-dev-docs/prompt_examples.md`](author-dev-docs/prompt_examples.md). AI output is checked against the source data and the official documentation. Mistakes caught along the way are recorded here.

#### AI corrections log

Places where AI output was wrong or incomplete, and how each was caught:

1. **Booking-rate bias.** The AI's first design review said that leaving calls with no outcome yet out of the booking-rate denominator would correct the low recent rates. Checking the data showed that late outcomes only ever arrive on *answered* calls. The calls with a known outcome therefore lean towards missed and voicemail, and the fix only halves the gap (−1.4 points instead of −3.0). This led to the decision to flag recent data as provisional.
2. **The "partial day".** The AI's project notes and first review treated 2026-10-30 as a partial day to special-case. Working through timezones showed that's only true in UTC: in US time, those calls are on the evening of Oct 29. The special case was replaced by a general rule: flag any chart bucket that ends after "now".
3. **Live feed design.** The first review proposed a feed of calls sorted by start time, with late outcomes updating rows in place. Those rows are 1–3 days old, so the updates would have happened off-screen. Caught while designing the feed endpoint, and replaced by an activity feed.
4. **One clock doing two jobs.** The AI-written design draft anchored "last 7 days" to the replay clock. That clock keeps running for 59 simulated hours after the last call so late outcomes can arrive. A finished replay would therefore have shown three empty days, looking like an outage, and inflated budget per booking by about 60%. This was caught by a separate AI reviewer briefed to read the draft as the engineer who would build it. The fix: a second anchor, `dataNow`, which stops at the last call.
5. **A latency target the design couldn't meet.** The same draft committed to a 1-second freshness target, but also had the charts wait 1 second before refetching. The same review caught it, and the wait was cut to 250 ms.
6. **A reconnect that could wedge the table.** The AI's epoch filter could leave the table stuck after a reconnect. Caught in code review; any epoch change now refetches.
7. **A smoke test that only passed on a freshly started stack.** Caught in review; the test now restarts the replay first.
8. **A line-ending failure on Windows.** One test failed after a fresh checkout on Windows converted line endings to CRLF. Fixed with a `.gitattributes` that keeps text files LF.
9. **Hourly shading on the wrong bucket.** The chart marked partial buckets by label, but hourly labels repeat across days, so the shading landed on the first match. Fixed by addressing buckets by index.
10. **Raising the bundle budget instead of fixing the bundle.** When ECharts pushed the initial bundle over budget, the AI's first fix was a bigger budget. Replaced by lazy-loading the chart with `@defer`.
11. **A table that hid its last four columns at desktop width.** Unit tests passed; it was caught only by looking at a screenshot. Fixed, and pinned by an end-to-end check that all 13 columns fit at 1440 px.
12. **CSS that fixed nothing.** The AI's fix for the date-toggle dividers matched no element. Re-review caught it, and a close-up screenshot confirmed the real fix.
13. **A replay status stuck on "Replaying".** After the replay finished, the status line could stay on "Replaying late outcomes", because the `subscribed` message carried no replay state and a finished response was discarded once the clock was frozen. Caught by the final whole-branch review (reproduced by running the reducer). Fixed by announcing the replay state on subscribe and making "finished" final within an epoch.
14. **A table that collapsed and lost its sort on every filter change.** The KPI header and table were swapped for skeletons on every reload. Caught by the same review. Fixed by keeping the widgets mounted while they reload.

---

## Data notes

The dataset (`challenge-docs/*.csv`) is synthetic and deliberately messy. These facts shape the design:

- **`calls.csv` is an update log, not one row per call.** It has 5,411 rows for 5,000 calls.
  - **Late outcomes (311 calls):** a later row adds the outcome 24–72 h after the call. Recent booking rates are therefore provisional.
  - **Re-sent events (85 calls):** rows that are identical apart from `updated_at`.
  - Rows are deduplicated by `call_id`, keeping the newest `updated_at`. File order is not trusted.
- **Pending outcomes:** 41 calls never receive an outcome. They are shown as pending, not dropped.
- **Calls without a campaign:** 144 calls come in on tracking numbers with no campaign. Their channel is still known, but their campaign can't be inferred from the tracking number.
- **"Now" comes from the data.** The last call starts at 2026-10-30T02:22:51Z, and "last 7 days" is measured from there, not from the wall clock. In UTC, 2026-10-30 looks like a partial day, but those 9 calls are evening calls on Oct 29 in US time. Any chart bucket that ends after "now" is flagged as partial.
- **Timestamps are UTC.** Bucketing into hours and days uses real IANA timezone conversion. `America/Phoenix` doesn't observe daylight saving time.
- **Budget is not spend.** `daily_budget_usd` is a budget. Any cost figure derived from it assumes the full budget was spent, and is labelled as an estimate.

---

## Repository layout

```text
api/                       Express 5 + TypeScript backend (Node 24 in Docker)
  src/contracts/           types and the selection function shared with web; no dependencies
  src/http/                app, routes, zod query schemas, problem+json errors
  src/ingestion/           CSV parsing, validation, idempotent upsert, content hash
  src/replay/              replay engine, simulated clock, CallEventSource port
  src/realtime/            WebSocket hub (subscribe, resync, ping)
  src/repositories/        SQLite access (in memory)
  src/services/            metrics, activity feed, statistics, time and bucketing
  test/                    shared fixtures and helpers (specs sit beside the code)
web/                       Angular app, served by nginx in Docker
  src/app/pages/           dashboard page
  src/app/components/      top-level widgets: KPI header, source table, volume chart, feed, filters, replay control
  src/app/services/        API client, live stream, URL-backed query state, latency recorder
  e2e/                     Playwright suite against the compose stack
  nginx.conf               static files, /api and WebSocket proxy
author-dev-docs/           design, review, prompt examples, and diagrams/ (export script, PNG, PDF)
challenge-docs/            the brief's CSVs
compose.yaml               api + web; only web publishes a port (8080)
```

The required `pages/`, `components/` and `services/` directories sit inside `web/src/app/`, where the Angular CLI expects them, and each has its tests beside its code. Request and response types, and the filter logic both sides use, live in `api/src/contracts/`, and the frontend imports them as `@contracts/*`. The full layout is in section 13 of the design document.
