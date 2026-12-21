# Call Insights Dashboard

A real-time call insights dashboard for a marketing manager. Its core purpose is to show **call outcomes by marketing source**: which channels and campaigns bring in booked appointments and qualified leads, and which bring in calls that don't convert.

> **Status: design phase.** No application code exists yet. This README is updated as each phase lands. Sections marked *TBD* are filled in once the work they describe exists. The README won't describe anything that hasn't been built.

---

## Running locally

Prerequisite: Docker (with Compose). Nothing else needs to be installed.

```bash
docker compose up --build
```

Then open <http://localhost:8080>. nginx serves the web app and proxies `/api/` and the WebSocket to the API container.

### Smoke test

One Playwright test drives the running stack in Chromium: it restarts the replay, then checks that the table renders, the connection goes `Live`, a new feed entry arrives, and `RELOAD DATA SET` restarts the replay. Because it restarts the replay itself, it passes against a stack that has been running for a long time. With the compose stack up:

```bash
npm ci --prefix web                # once: installs web dependencies
npm run e2e:install --prefix web   # once: downloads Chromium
npm run e2e --prefix web
```

---

## Decision summary

### What I built

*TBD.* Work so far:

- Reviewed the initial system design (`author-dev-docs/system-design-baseline-doc.txt`) against the brief and the dataset. The review is in [`author-dev-docs/system-design-proposal-analysis.md`](author-dev-docs/system-design-proposal-analysis.md).
- Resolved each finding of that review into the final design, [`author-dev-docs/system-design-final-draft.md`](author-dev-docs/system-design-final-draft.md). Its decision log maps every finding to what was decided and why.

### Key trade-offs

Decisions are recorded here as they're made. The full reasoning is in `author-dev-docs/system-design-final-draft.md`.

**Scope: one required feature, four chosen ones.** The brief's only hard requirement is call outcomes by marketing source. I also chose to build:
- call volume over time (last 7 days, hourly and daily);
- a live feed of recent calls;
- filters for date range, source and outcome;
- a KPI header.

A repeat-caller view is a stretch goal.

**Live data is a replay of the dataset, which stops at the end, with a RELOAD DATA SET button.** The data is a static CSV, so the backend replays it on a simulated clock at 60× speed, starting from the last full business day. When the data runs out, the replay stops rather than looping or inventing new calls. That way every number on screen comes from the real dataset.

The **RELOAD DATA SET** button in the top-right corner restarts the replay from the beginning. I added it so a demonstration of the app can run smoothly at any time once the app is running, without restarting containers or waiting for a loop to come round. Next to the button, the dashboard shows whether the replay is still running and what time the data is current to.

The trade-off is that the reload is a shared, unauthenticated action: pressing it resets the data for every open dashboard. That's acceptable for a local demo. In production this control wouldn't exist, or would be restricted to admins.

*Status: built. The replay engine, the status text with the connection state, and the reload button all work end to end.*

**Recent data is shown but flagged as provisional.** Outcomes can arrive up to 72 hours after a call, and only on answered calls, so recent booking rates read low. Over the last 3 days of the dataset, the rate is 23.1% as of "now" and 24.5% once every outcome has arrived. Rather than hiding the last 3 days, or showing them without comment, the dashboard includes them and marks them as provisional. *Status: built in the API, the KPI header and the source table, and in the volume chart, where provisional bars are hatched.*

**Latency: a 1-second freshness target instead of 200 ms.** The original design targeted 200 ms, based on a misreading of a perception study. The commitment is now that 95% of pushed events render within 1 second of the server applying them. That's measurable, and it fits a user who acts on days of data. The 200 ms figure is kept as a design note, and the observed latency will be reported against both. *Status: decided, not yet built.*

**Transport: WebSocket rather than Server-Sent Events.** SSE would have been less code for a feed that only flows from server to client. I chose WebSocket because it fits the RxJS-based frontend and leaves room for two-way features. The cost is that heartbeat, reconnect and resume-after-reconnect logic have to be built and tested rather than coming free with the browser. *Status: built and unit-tested (reconnect with backoff, resume after a gap). The Playwright smoke test covers the live path through nginx: going Live, a live feed update and a reload.*

**Numbers are calculated on the server.** Two metrics endpoints serve the charts and the KPI header, and all the data rules (deduplication, pending outcomes, the provisional window, timezones) live in one tested service on the server. Shipping every call to the browser would have meant fewer endpoints, but it would have spread those rules across two places and wouldn't scale beyond the demo. *Status: decided, not yet built.*

**The live feed shows activity, not just new calls.** Late outcomes arrive on calls that are 1–3 days old. In a list sorted by call time, a call turning into a booking would happen off-screen. So the feed lists the newest activity first, and an outcome arriving gets its own entry ("Call from 2 days ago → booked, $450"). I chose this because it costs little and gives users clear, up-to-date information. The cost is that one call can appear twice, so the two kinds of entry are worded and styled differently. *Status: built.*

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

**Testing follows risk.** Vitest runs the tests in both apps, which is the Angular CLI's default. Most tests target ingestion and metrics, because that's where wrong numbers would come from. These include a property test that replaying the data in any order gives the same result. One Playwright smoke test covers the path unit tests can't reach: the live WebSocket through nginx. A full browser test suite didn't fit the timebox. *Status: the smoke test is built (`web/e2e/smoke.spec.ts`); it needs the compose stack running.*

**Charts use the viewer's timezone, with a selector.** Calls are stored in UTC, and the offices span five US timezones. The hourly and daily charts default to the browser's timezone, which is how a manager thinks about "today", and a selector offers the office zones plus UTC. A fixed company timezone would have been simpler, but wrong for anyone elsewhere. *Status: built in the filters panel and the drawer; the choice is kept in the URL.*

**The volume chart stacks calls by outcome.** It shows the last 7 days daily or hourly in the selected timezone, with one stacked series per outcome plus pending. Provisional buckets are hatched and a bucket that ends after "now" is shaded and labelled "partial". A "View as table" toggle shows the same numbers as a table, which is also the accessible alternative to the canvas. The outcome colours come from one set of CSS custom properties in `styles.scss`, shared with the table legend. Light-mode check with the dataviz palette validator: the grey used for pending fails its chroma floor on purpose (grey means "not known yet"), and yellow and grey were under 3:1 contrast against white until they were darkened (see the states and accessibility entry below), so the legend and the table view still carry the meaning. *Status: built. The chart refreshes quietly on live changes and reloads on an interval switch, through the same loader as the table.*

**Every widget has a loading, an error and an offline state, and the page works on any screen.** While data loads, each widget shows a skeleton (`aria-busy`). If a request fails, or the API is down, it shows an alert with a Retry button that names the widget. While the connection is `Offline` a banner reads "Live updates paused. Reconnecting…", and a polite live region announces connection changes and "Replay restarted". The layout never scrolls the page sideways at 375, 1024 or 1440 px: the KPI tiles wrap, and the table scrolls inside its own box with the Source column fixed. Tab order follows the page structure (search, replay control, filters, table, chart toggles, feed), with no positive `tabindex`. Rate cells are compact (value and interval bar, then `n` and the `low sample` / `provisional` labels) and aren't tab stops; the "outcomes can arrive up to 72 hours after a call" explanation sits behind one info button above the table and on each rate tile, so it works by keyboard and touch. Two outcome colours were darkened to reach 3:1 against white (WCAG 1.4.11): not qualified `#f2a600` to `#c68800` and pending `#9c9c9c` to `#949494`. The cost is that missed and not qualified are closer for red-green colour blindness (deuteranopia delta-E 5.1, below the validator's 8 target); outcomes are always labelled in the legend and table, so colour isn't the only signal. An axe-core scan (WCAG 2.0 to 2.2 A and AA) runs in the Playwright smoke test and fails on serious or critical violations. *Status: built.*

### What I'd do differently with more time

*TBD.*

### What I intentionally left out

*TBD.*

### Total AI spend

| Session | Focus | `/cost` |
|---|---|---|
| 1 | Design review against the brief and dataset | *TBD* |
| **Total** | | ***TBD*** |

### How I used AI

Claude Code is used throughout, under human review. Representative prompts are collected in [`author-dev-docs/prompt_examples.md`](author-dev-docs/prompt_examples.md). AI output is checked against the source data and the official documentation. Mistakes caught along the way are recorded here.

#### AI corrections log

Places where AI output was wrong or incomplete, and how each was caught:

1. **Booking-rate bias.** The AI's first design review said that leaving calls with no outcome yet out of the booking-rate denominator would correct the low recent rates. Checking the data showed that late outcomes only ever arrive on *answered* calls. The calls with a known outcome therefore lean towards missed and voicemail, and the fix only halves the gap (−1.4 points instead of −3.0). This led to the decision to flag recent data as provisional.
2. **The "partial day".** The AI's project notes and first review treated 2026-10-30 as a partial day to special-case. Working through timezones showed that's only true in UTC: in US time, those calls are on the evening of Oct 29. The special case was replaced by a general rule: flag any chart bucket that ends after "now".
3. **Live feed design.** The first review proposed a feed of calls sorted by start time, with late outcomes updating rows in place. Those rows are 1–3 days old, so the updates would have happened off-screen. Caught while designing the feed endpoint, and replaced by an activity feed.
4. **One clock doing two jobs.** The AI-written design draft anchored "last 7 days" to the replay clock. That clock keeps running for 59 simulated hours after the last call so late outcomes can arrive. A finished replay would therefore have shown three empty days, looking like an outage, and inflated budget per booking by about 60%. This was caught by a separate AI reviewer briefed to read the draft as the engineer who would build it. The fix: a second anchor, `dataNow`, which stops at the last call.
5. **A latency target the design couldn't meet.** The same draft committed to a 1-second freshness target, but also had the charts wait 1 second before refetching. The same review caught it, and the wait was cut to 250 ms.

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

*Decided, not yet built.* There are two apps:

- `api/`: the backend.
- `web/`: the Angular frontend. The required `pages/`, `components/` and `services/` directories sit inside `web/src/app/`, where the Angular CLI expects them.

Request and response types, and the filter logic both sides use, live in `api/src/contracts/`, and the frontend imports them from there. The full layout is in section 13 of the design document.
