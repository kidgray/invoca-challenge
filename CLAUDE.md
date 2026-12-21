# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Take-home build for Invoca: a real-time call insights dashboard for a marketing manager. It must show call outcomes by marketing source. The brief is `challenge-docs/Conversation Intelligence Async Assessment_ Build Candidate Prompt – Micah Allauca.docx`. It is untracked and contains personal names, and the repo will be public, so don't commit it.

## Current state

- The app is built: `api/` (Express 5 + TypeScript backend), `web/` (Angular frontend served by nginx) and `compose.yaml`.
- Keep the README's decision summary current when a decision lands.

## Commands

- `docker compose up --build`: runs the whole stack. Open <http://localhost:8080>.
- `npm test`: runs the api and web unit suites (root script). Per package: `npm test --prefix api` and `npm test --prefix web -- --watch=false`.
- `npm run e2e --prefix web`: Playwright suite against the running compose stack. Run `npm run e2e:install --prefix web` once to download Chromium. It restarts the replay, which resets every open dashboard.
- `DATA_DIR=../challenge-docs npm run dev --prefix api`: API dev server on port 3000.
- `npm start --prefix web`: Angular dev server on port 4200, proxying `/api` to port 3000.
- `node author-dev-docs/diagrams/export.mjs`: re-exports the architecture diagram to PNG and PDF. Run it after changing design §11.1.
- There is no lint script.

## Required structure (from `author-dev-docs/project-setup-instructions.txt`)

- Four code directories: `api`, `components`, `pages`, `services`.
- Each subdirectory of `pages/` is a self-contained module with its template, `.ts` files and tests. Components and services each have their `.ts` file and tests.
- Work in phases: plan first, then implement one feature at a time.
- The app must run on any machine through docker-compose.
- The design is `author-dev-docs/system-design-final-draft.md`, and it is approved. It places the three frontend directories at `web/src/app/{pages,components,services}` and the backend at `api/` (§13).

## Angular conventions

- **No Angular signal APIs.** Don't use `signal`, `computed`, `effect`, `toSignal`/`toObservable`, `input()`/`output()`/`model()`, signal queries (`viewChild()` and the like), or `resource`/`httpResource`. Use RxJS, `BehaviorSubject`-backed services, the `async` pipe (with `@let`), `@Input()`/`@Output()` with `EventEmitter`, and `@ViewChild()`. The author must be able to explain every pattern in an interview.
- Change detection is zoneless (the Angular default). Template state must reach the view through the `async` pipe or template event bindings. Never assign a component field from inside a `subscribe` callback and expect the view to update.

## Data gotchas (`challenge-docs/*.csv`)

- `calls.csv` is an update log, not one row per call: 5,411 rows cover 5,000 `call_id`s, and some calls have up to 3 rows. Deduplicate by keeping the row with the greatest `updated_at`. Don't rely on file order, which is wrong for some calls. Calls with more than one row are one of two kinds:
  - Late outcome (311 calls): the first row has no outcome, and a later row adds it, with revenue if booked, 24–72h after the call ended. Booking rates for the most recent ~3 days are therefore understated until the outcomes arrive.
  - Re-sent event (85 calls): the rows are identical apart from `updated_at`. Ingestion must store calls keyed by `call_id` so the same event arriving twice changes nothing.
- An empty `outcome` means the outcome isn't known yet. 41 calls never get one, and they are spread across the whole 60 days, not just the last few. Show them as pending rather than dropping them.
- Time range:
  - The last call starts at 2026-10-30T02:22:51Z, so that's the dataset's "now". Anchor "last 7 days" to it, not the wall clock.
  - Oct 30 is a partial day only in UTC (9 calls). In US zones those 9 calls fall on the evening of Oct 29, and the data ends on Oct 29. Don't special-case a date. Flag any bucket that ends after `asOf` as partial.
  - Late outcomes only arrive on answered calls. Missed and voicemail outcomes are known immediately, so recent booking rates read low even with pending calls left out of the denominator.
  - The latest `updated_at` is 2026-11-01T13:33:15Z, and 25 rows have `updated_at` later than "now". When replaying the data as if it were live, show a call's state as of the latest row whose `updated_at` is at or before the current time.
  - Sundays have about 25 calls against about 85 on an average day. This is normal, not an anomaly.
- Timezones:
  - Timestamps are ISO 8601 UTC, and `locations.csv` gives each location's IANA timezone. Calls fall only between 07:00 and 20:00 local time.
  - `America/Phoenix` (Canyon Office) doesn't observe daylight saving time.
  - The whole dataset falls within US daylight saving time, which ends 2026-11-01. Use real timezone conversion rather than fixed offsets.
- Campaigns and tracking numbers:
  - Tracking numbers +1-555-0100 to 0111 map 1:1 to campaigns cmp_01 to cmp_12.
  - +1-555-0190 to 0199 have no campaign (144 calls, $15k booked revenue), and each takes calls from several channels, so the campaign can't be inferred from the tracking number.
  - `marketing_channel` is always filled in, and it always matches the campaign's `channel` in `campaigns.csv`.
- Revenue and spend:
  - `revenue_usd` is filled in only when `outcome = booked`.
  - `daily_budget_usd` is a budget, not actual spend. Computing spend as budget × days assumes the full budget was spent, and the README should say so.
- Which patterns are real: differences in booking rate by campaign and channel are real. Differences in booking or answer rate by agent, location, hour, weekday or week are statistically indistinguishable from chance, so don't present them as insights.

## Deliverables that shape the repo

- `README.md` must hold the decision summary: what was built, trade-offs, what we'd do with more time, what was left out, and the total AI spend from `/cost`. Update it whenever a phase or a decision lands. Only describe what exists, and don't record a recommendation as a decision until the author accepts it.
- `author-dev-docs/prompt_examples.md` is a curated list of the author's prompts for reviewers. Add a prompt when it shows critical thinking or architecture judgment. Quote it verbatim and add a short note on what it was meant to achieve. Skip routine prompts.
- The design review is in `author-dev-docs/system-design-proposal-analysis.md`. Its recommendations are proposals, not decisions.
- An architecture diagram (frontend, backend, data layer, external systems) is submitted separately.
