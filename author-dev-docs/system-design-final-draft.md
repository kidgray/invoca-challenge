# Call Insights Dashboard: System Design (Final Draft)

> **Status: final draft, awaiting the author's approval.** This document replaces `system-design-baseline-doc.txt`. It was built by resolving each finding in `system-design-proposal-analysis.md` in turn. The [decision log](#decision-log) at the end maps every finding to how it was resolved.

---

## 1. Purpose

A real-time call insights dashboard for a **marketing manager**. It answers two questions: how are our inbound calls performing, and which marketing sources bring in the calls that matter?

The brief has one hard requirement: **show call outcomes by marketing source.** Everything else in this document is a scope decision, and is labelled as one.

---

## 2. Functional requirements

| ID | Requirement | Origin | Priority |
|---|---|---|---|
| FR-1 | **Outcomes by marketing source.** Sources are grouped by channel, and each channel expands to show its campaigns plus a "No campaign" row (§8). For each source: the number of calls, a breakdown by outcome (pending included), booking and qualified rates with n and a 95% interval, and revenue (§10). | Brief (**required**) | P0 |
| FR-2 | **Call volume over time.** The last 7 days measured from the dataset's "now", in hourly and daily views. | Brief idea, chosen | P0 |
| FR-3 | **Live activity feed,** newest first by update time. It shows new calls with their outcome, and shows late outcomes as their own "Outcome arrived" entries linked to the original call (§7.3). | Brief idea, chosen | P0 |
| FR-4 | **Filters** for date range, marketing source and outcome, applied to every widget. The date range and source narrow everything. **The outcome filter narrows counts, the volume chart and the activity feed, but not rates.** Booking rate, qualified rate, answer rate and budget per booking are always computed over every outcome within the date and source selection, and are marked "Rates include all outcomes" while an outcome filter is active. | Brief idea, chosen | P1 |
| FR-4a | **Search** in the sticky top bar. A case-insensitive text match on campaign name, channel, location name, tracking number and call ID. It behaves like the other filters: it narrows every widget (rates included), and it's stored in the URL as `q`. Applied 300 ms after typing stops. | Own addition | P1 |
| FR-5 | **KPI header:** calls, answer rate, booking rate, revenue, and estimated cost per booking (from budget, labelled as an estimate). | Own addition | P1 |
| FR-6 | **RELOAD DATA SET control.** A button in the top-right corner restarts the replay. Next to it, the dashboard shows whether the replay is running or finished, and the time the data is current to. See §3.4. | Own addition (demo support) | P1 |
| FR-7 | **Repeat versus first-time callers** by source. 895 of the 2,040 distinct callers called more than once. | Own addition | Stretch |

### 2.1 Screen layout

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ [🔍 Search campaigns, locations, tracking numbers, call IDs ]  Live ● Replaying │  ← sticky top bar
│                                         · as of Oct 29 14:03 · 60×  [RELOAD DATA SET] │
├───────────────┬──────────────────────────────────────────────────────────────┤
│ Filters       │  KPI header: Calls · Answer rate · Booking rate · Revenue ·   │
│               │              Est. budget per booking                          │
│ Date range    ├──────────────────────────────────────────────────────────────┤
│ (7/30/60 d,   │  Outcomes by marketing source (Angular Material table)        │
│  custom)      │  ▸ Paid search   812  booked … pending  22% ├─●─┤  $…  …     │
│ Source        │    ▸ Search - Core Services  …                                │
│ (channels ›   │    ▸ No campaign  …                                           │
│  campaigns)   ├──────────────────────────────────────────────────────────────┤
│ Outcome       │  Call volume over time (hourly | daily), provisional hatched  │
│ Timezone      ├──────────────────────────────────────────────────────────────┤
│               │  Activity feed (newest first)                                 │
└───────────────┴──────────────────────────────────────────────────────────────┘
```

- **Top bar.** Sticky and always visible. It holds the search field, then the connection status, replay status and **RELOAD DATA SET**, aligned to the right. On narrow screens it also shows a **Filters** button with the number of active filters. Below about 600 px it wraps to two rows: the search on top, then the status, **RELOAD DATA SET** and **Filters** underneath. Below 480 px the Filters button is icon-only, and keeps its accessible name.
- **Filter panel.** A sticky left sidebar on screens 1024 px and wider. It holds the date range (presets plus a custom range), marketing source (channels with their campaigns nested; the checkboxes behave as a tree, so a channel is ticked exactly when all its campaigns are, and a partial selection shows as indeterminate), outcome (with the note "Rates include all outcomes" while active) and timezone. Changes apply immediately.
- **Filter drawer.** Below 1024 px, the same panel opens in a full-height dialog from the right. It traps focus, closes on Escape and returns focus to the button. Changes apply only on **Apply**, and **Clear all** resets them.
- **Outcomes by marketing source** is an **Angular Material table** (`mat-table` with `MatSort`), described in §10.4.
- **Filter state lives in the URL** (query parameters: `from`, `to`, `preset`, `source`, `outcome`, `q`, `tz`). Links can be shared, and back and forward work. The URL is the only source of truth for the selection.

---

## 3. Real-time event source: replaying the dataset

The data is a static CSV, so live events have to be produced from it. The backend replays `calls.csv` against a simulated clock. Every replayed row goes through the same ingestion path a production webhook or queue consumer would use.

### 3.1 Clock and configuration

| Setting | Default | Purpose |
|---|---|---|
| `REPLAY_START` | `2026-10-29T12:00:00Z` | Where the simulated clock starts. This is the start of the last full business day, so the 7-day charts are already full when the app opens. |
| `REPLAY_SPEED` | `60` | Simulated seconds per real second. |

Two timestamps are returned in every API response and stream event. Neither is ever taken from the wall clock.

| Field | Meaning | Drives |
|---|---|---|
| `asOf` | The replay clock: the current simulated time. It runs until the last row is applied (2026-11-01T13:33:15Z), then freezes at that row's `updated_at`. | Which rows are visible, the provisional window (`provisionalFrom = asOf − 72 h`), and the "as of" status text |
| `dataNow` | The anchor for relative ranges: `min(asOf, the latest call start in the source)`. It stops at 2026-10-30T02:22:51Z, about 14 minutes into the replay. A live production source would report no last call start, so `dataNow` would equal `asOf`. | "Last 7 days" and other relative ranges, `partial` buckets, and the number of budget days |

**Why there are two.** After the last call, the replay clock keeps running for another 59 simulated hours so that late outcomes can arrive. If ranges were anchored to that clock, a finished replay would show the window Oct 26 to Nov 1. That ends in three days with no calls, which looks like an outage, and budget per booking would read about 60% too high. The dataset simply ends; that isn't a quiet weekend. The provisional window stays on `asOf`, because whether an outcome can still arrive depends on the clock, not on when the last call happened.

**Why 60×.** At real speed the data produces one event every 5.8 minutes (median), so the dashboard would look frozen. At 60× that's about one every 6 seconds, and the busiest hour (22 events) becomes about 22 events a minute. That keeps the feed readable while the charts visibly move.

### 3.2 Lifecycle

1. **Boot.** Load the CSVs and validate them. Sort the rows by `updated_at`, because file order is wrong for 13 calls. Apply every row with `updated_at ≤ REPLAY_START` in bulk.
2. **Replay.** As the simulated clock passes each remaining row's `updated_at`, apply that row through the ingestion service and publish any resulting state change to the stream.
3. **Finish.** After the last row (`updated_at` 2026-11-01T13:33:15Z), the replay stops and its state becomes `finished`. `asOf` freezes at that row's `updated_at`, or at the replay start if that is later: a clock running past the end of the data means nothing, and it would keep moving `provisionalFrom`. An empty `calls.csv` is therefore a valid dataset: the replay is finished at boot, `asOf` is the replay start, and every endpoint answers with zeros. Nothing is looped or generated. `dataNow` stopped moving earlier, at the last call start, so the charts never fill up with empty days.

With the defaults, the timeline is:

- about 14 minutes of live calls until the dataset's "now" (2026-10-30T02:22:51Z);
- then about an hour in which 25 late-outcome updates arrive;
- then `finished`.

### 3.3 Swappable event source

The replayer sits behind a `CallEventSource` interface. The demo uses `CsvReplaySource`. A production implementation would consume call-tracking webhooks or a queue, and nothing downstream of ingestion would change.

### 3.4 RELOAD DATA SET

The **RELOAD DATA SET** button in the top-right corner of the dashboard restarts the replay from `REPLAY_START`. Its purpose is to make sure a demonstration can run smoothly at any time once the app is running.

**Request.** The button calls `POST /api/v1/replay/reload`. This is the only endpoint that changes anything. The server then:

1. reseeds the database in a single transaction;
2. resets the simulated clock;
3. increments `replayEpoch`;
4. broadcasts a `replay.reloaded` event.

**Every open dashboard is affected,** because replay state lives on the server. Every response and stream event carries `replayEpoch`. When a client sees the epoch change, it clears its feed and refetches everything. This stops one tab from showing a mix of data from before and after a reload.

**User experience.**
- The button is disabled while a reload is in flight, so a double-click can't trigger two reloads.
- There's no confirmation dialog, because reloading loses no real data.
- A short message confirms that the replay has restarted.
- Next to the button, a status shows `Replaying · as of <asOf> · 60×`. Once the last call has started, it changes to `Replaying late outcomes · calls through <dataNow>`, and at the end to `Replay finished · calls through <dataNow>`.

**Security.** Without authentication, anyone who can reach the app can press the button. That's acceptable for a local demo. In production the control wouldn't exist, or would be restricted to admins.

### 3.5 Approaches considered

| Approach | Trade-off | Outcome |
|---|---|---|
| **Stop at the end, plus RELOAD DATA SET** | Every number on screen is real data, and the person presenting controls when the replay runs. Costs one small endpoint. | **Chosen** |
| Loop automatically | Always moving, but the charts jump backwards without warning, which confuses viewers mid-demo. | Rejected |
| Generate synthetic calls once the data runs out | Runs forever, but costs about half a day and mixes generated calls into the real patterns the dashboard is meant to show. | Rejected. Listed as a "more time" item. |

---

## 4. Data ingestion and correctness

### 4.1 What the data actually is

`calls.csv` is an **update log**, not one row per call. These counts were checked directly against the file:

| Fact | Count |
|---|---|
| Rows / distinct `call_id`s | 5,411 / 5,000 |
| Late outcome: the first row has no outcome, and a later row adds it 24.3–71.6 h after the call ended | 311 calls |
| Re-sent event: identical apart from `updated_at` | 85 calls |
| Calls whose rows appear out of `updated_at` order in the file | 13 |
| Calls that never get an outcome | 41 |
| Calls with no campaign (tracking numbers +1-555-0190 to 0199) | 144 |
| Rows with `updated_at` later than the last call start | 25 |

Late outcomes only ever arrive on **answered** calls. Missed and voicemail outcomes are known immediately. The late outcomes split into 135 not qualified, 89 booked and 87 qualified lead.

### 4.2 Ingestion rules

Every row, whether it comes from the boot load or the replay, goes through one ingestion service:

1. **Validate at the boundary.** Parse each row against a schema. Reject malformed rows, count them by reason, and expose the counts through `GET /api/v1/meta`. Never drop a row silently. Timestamps are normalised to one ISO precision (milliseconds, UTC) on the way in, so comparing them as strings orders them correctly even when a webhook row carries fractional seconds. Also check that `marketing_channel` matches the campaign's channel. The check passes on this data, but it protects the joins if the data changes. Two row invariants are checked the same way: `revenue_usd` may only be present when `outcome` is `booked` (`revenue_without_booking`), and a call can't end before it starts (`ended_before_started`). All three CSVs are read with a byte-order mark tolerated, so a file saved by a spreadsheet tool still parses. A malformed `campaigns.csv` or `locations.csv` row is a startup error, not a rejection count, and its message names the file, the line and the column.
2. **Keep an append-only log.** Every valid row is appended to `call_events`, which assigns a monotonically increasing `seq`. The stream uses `seq` to resync clients after a reconnect.
3. **Only newer rows overwrite current state.** `calls` holds one row per `call_id`. A row replaces the stored state only when its `updated_at` is newer, via `INSERT … ON CONFLICT(call_id) DO UPDATE … WHERE excluded.updated_at > calls.updated_at`. Late, early and out-of-order deliveries therefore converge on the same state.
4. **A change in content, not a change in timestamp, is what makes something news.** Each row gets a hash of its business fields, meaning every field except `updated_at`. If the hash matches the stored one, `updated_at` is advanced but no `call.upserted` event is published. Without this, the 85 re-sent events would make the live feed flash calls that haven't changed.
5. **Pending is a real state.** An empty `outcome` is stored and returned as `pending`. It's never filtered out, and it appears in every outcome breakdown.

### 4.3 Provisional data (the last 72 hours)

Outcomes can arrive up to 72 h after a call, and only on answered calls. So the calls whose outcome is already known lean towards missed and voicemail, and recent booking rates read low, whatever the denominator. Over the last 3 days, measured at the dataset's "now":

| | Booked ÷ known outcomes | Booked ÷ all calls |
|---|---|---|
| As of "now" | 23.1% | 21.2% |
| After all outcomes arrive | 24.5% | 24.2% |

**Decision: include every call, and flag the provisional window.**

- **The API defines the window.** Responses carry `provisionalFrom` (`asOf` − 72 h), and each time-series bucket carries `provisional: true|false`. The client never hard-codes 72 h.
- **Charts.** Buckets in the provisional window are drawn hatched or lighter, with a legend entry: a caption under the chart reads "Hatched bars: provisional (outcomes may still arrive)".
- **Rates.** Any rate whose date range overlaps the window shows a "provisional" badge. Its tooltip reads: *"Outcomes can arrive up to 72 hours after a call, so recent rates tend to read low."*
- **During the replay,** the window moves with `asOf`, and late outcomes visibly fill in as they arrive.

Approaches considered:

| Approach | Trade-off | Outcome |
|---|---|---|
| **Include and flag as provisional** | The manager sees all the data and knows which part to trust less. Costs one flag in the API and one visual treatment. | **Chosen** |
| Leave the last 72 h out of rates | Accurate rates, but always 3 days behind, and a "last 7 days" rate quietly covers only 4 days. | Rejected |
| No special handling | Simplest, but recent rates are understated with no warning, which could lead a manager to cut a healthy campaign. | Rejected |

How rates treat pending calls (the denominator) is decided under M6.

---

## 5. Freshness and latency

### 5.1 Commitments

- **Freshness SLO.** The 95th percentile of the time from the server applying an event to an open dashboard rendering it stays **under 1 second**.
  - **Scope: the whole dashboard.** The target covers both the activity feed and the charts and KPIs.
- **How it's measured.** The server stamps each stream event with `emittedAt`.
  - **Per surface.** The feed, the table and the chart are each timed separately. Each surface settles its own sample for an event when it has drawn that event, and the p95 is kept per surface (the development readout also shows the overall figure).
  - **Feed entry:** "rendered" means the entry is on screen.
  - **Charts and KPIs:** "rendered" means ECharts has finished drawing the refetched data. The refetched response's `meta.seq` shows which events that render includes, and each of those events is timed.
  - The client records `renderedAt − emittedAt` per event and keeps a rolling p95, available in development builds.
- **Budget.** A 250 ms wait to batch events, a refetch of in-memory metrics (tens of milliseconds), and the render. That fits comfortably within 1 s (§6.3).
  - **Clock skew.** In the Docker demo both timestamps come from the same machine, so skew doesn't arise. Across machines, the client would first estimate the clock offset from the HTTP `Date` header.
- **Data latency, stated plainly.** Outcomes can arrive up to 72 hours after a call. The dashboard shows this through the provisional flag (§4.3). The push delay is not what limits a manager's decisions; late outcomes are.

**Why 1 second.** It keeps the dashboard feeling live. It's cheap to meet. And a tighter target adds nothing to decisions made on hours or days of data. At peak, the real data produces 3 events a minute (about 22 a minute at 60× replay), so throughput isn't a concern.

### 5.2 Design note: the original 200 ms target

The baseline design set a 200 ms target for new insights reaching the user. It argued that 13 ms is enough for initial visual recognition, that 200 ms is when the brain forms a full conscious reaction (citing a 2014 MIT study), and that anything faster would be imperceptible. On review, the target was replaced by the 1 s SLO above, for these reasons:

- **The citation doesn't support it.** The study (Potter, Wyble, Hagmann & McCourt, 2014, *Detecting meaning in RSVP at 13 ms per picture*) found that people can detect a named target in pictures shown for as little as 13 ms. It doesn't identify 200 ms as a threshold for conscious reaction, and it says nothing about UI latency. About 200 ms is closer to human simple reaction time, which is a different quantity.
- **"Imperceptible below 200 ms" contradicts the study,** whose participants perceived images shown for 13 ms. The figure UX practice usually uses is about 100 ms for a response to *user input* to feel instantaneous (Nielsen's 0.1 s / 1 s / 10 s limits). Even that applies to actions the user triggers, not to events pushed while they may be looking elsewhere.
- **It was untestable and trivially met.** It had no start point, end point or percentile, and any design running locally in Docker would meet it.

**What's kept.** The measurement in §5.1 records the full distribution, so the README reports the observed p95 against both 1 s and 200 ms. If the demo comfortably beats 200 ms, that's a result worth showing, but it isn't the commitment.

---

## 6. Real-time transport: WebSocket

### 6.1 Choice and reasoning

The server pushes events over a **WebSocket** at `/api/v1/ws`. The server uses the `ws` library, and the client uses RxJS's `webSocket()` subject.

- **It fits the frontend's RxJS approach.** The dashboard is a composition of streams: filter changes, pushed events and HTTP refreshes. `rxjs/webSocket` makes the socket one more stream, with `retry()` handling reconnects.
- **It leaves room to grow.** A two-way channel allows the resume handshake below to be explicit. Later it would also allow server-side filtered subscriptions without changing transport.

Approaches considered:

| Approach | Trade-off | Outcome |
|---|---|---|
| **WebSocket (`ws` + `rxjs/webSocket`)** | Fits the RxJS-centred frontend and is two-way. Costs us building heartbeat, reconnect and resume logic, and testing it. | **Chosen** |
| Server-Sent Events | Less code: the browser reconnects on its own, and `Last-Event-ID` maps onto `seq`. But it's one-way, so server-side filtered subscriptions or an explicit resume handshake would mean changing transport later. | Rejected |
| Socket.IO | Rooms, acknowledgements and fallbacks, but its own protocol plus a client library is more machinery than one feed needs. | Rejected |

### 6.2 Message contract (version 1)

Every message is JSON with a `type` and `v: 1`. Server messages also carry `seq` (where relevant), `replayEpoch`, `emittedAt`, `asOf` and `dataNow`.

| Direction | `type` | Payload | When |
|---|---|---|---|
| Client → server | `subscribe` | `replayEpoch \| null`, `lastSeq \| null` | Right after the socket opens |
| Server → client | `subscribed` | `resync: "replay" \| "snapshot"`, `replayState: "replaying" \| "finished"`, current `replayEpoch`, `asOf` | Reply to `subscribe` |
| Server → client | `call.upserted` | `change: "created" \| "outcome_resolved" \| "updated"`, `call: CallDto` | A row changed a call's business fields (§4.2 rule 4) |
| Server → client | `clock.tick` | (common fields only) | Every 2 s of real time while the replay runs |
| Server → client | `replay.finished` | (common fields only) | The log is exhausted |
| Server → client | `replay.reloaded` | new `replayEpoch` | After RELOAD DATA SET |

### 6.3 Behaviour

- **Snapshot and stream consistency.**
  1. The client opens the socket first and buffers incoming events.
  2. It fetches its REST snapshot. Every REST response includes the `seq` high-water mark at the moment of the query.
  3. It applies buffered and future events only where `seq` is above that mark.

  This closes the gap between snapshot and stream without creating duplicates.
- **Resync after a reconnect.** The client sends its last `replayEpoch` and `seq`.
  - Same epoch, and the missed events are still in `call_events`: the server replies `resync: "replay"` and sends them in order.
  - Otherwise: `resync: "snapshot"`. The client refetches its REST data and applies the same rule as above.
- **Liveness.**
  - The server sends WebSocket ping frames every 15 s and terminates connections that miss a pong.
  - The client treats 10 s without any message (`clock.tick` included) as a dead connection and reconnects.
  - Once the replay has finished, `clock.tick` stops. The client then relies on the server's pings instead, and the dead-connection timer is suspended.
- **Reconnect.** `retry()` with exponential backoff plus jitter (1 s, 2 s, 4 s … capped at 30 s), reset after a successful connection. The UI shows a connection status: **Live**, **Reconnecting** or **Offline**.
- **Keeping charts current.** On `call.upserted` or `replay.reloaded`, the client waits 250 ms for more events (`auditTime(250)`), then refetches the metrics endpoints. It uses `switchMap`, so a newer refetch cancels one still in flight. Aggregation stays in one place, on the server.
  - **Why 250 ms.** That leaves room within the 1 s freshness target (§5.1) for the refetch and the render.
  - **Load.** Even at the 60× replay's busiest rate (about 22 events a minute), that's at most a few refetches a minute, each against in-memory data.
- **Filters.** The feed receives every event. The client applies the same filter function the server uses for queries. That function lives in shared code, so the two can't drift apart.
- **Epoch change.** A `replay.reloaded` message, or a `replayEpoch` mismatch on any message, clears the client's state and triggers a full refetch. A response whose epoch differs from the socket's is dropped and refetched only while the socket is live; while it is reconnecting or offline the socket's epoch may be the old process's, so the response is accepted and the reconnect's snapshot resync refetches.
- **Replay state.** `subscribed` carries `replayState`, so a client that joins or resyncs after the finish doesn't show "replaying". Within one epoch `finished` is final.
- **Epoch values.** `replayEpoch` is unique per boot (it starts from the boot time in milliseconds and adds 1 on each reload, so a restart can't land on an epoch that a previous process reached through reloads; at about 1.8 × 10¹² it is a safe integer in JSON and in the browser), and the hub replays missed events only when the client's `lastSeq` is at or below the server's highest `seq`. Otherwise it sends a snapshot resync, so a restarted API can't strand a client holding a `seq` from the old process.
- **Proxy.** nginx forwards `Upgrade` and `Connection` on `/api/v1/ws`, with `proxy_read_timeout` well above the 15 s ping interval.
- **Invalid subscribe.** A first message that isn't a `subscribe`, or whose `replayEpoch` or `lastSeq` isn't absent, `null` or a non-negative safe integer, closes the socket with code 1008 and reason `invalid subscribe`.
- **Frame size.** The only client frame is the small `subscribe`, so the server refuses frames over 4 KB (close 1009).
- **Backpressure.** Not a concern at these event rates. As a safeguard, the server closes any client whose outgoing buffer exceeds a fixed threshold, and that client then resyncs on reconnect.

---

## 7. API

### 7.1 Approach: aggregate on the server

The numbers on screen depend on the deduplication, pending, provisional and timezone rules. All of those rules live in **one unit-tested TypeScript metrics service on the server**. The browser renders what the API returns and never recomputes it.

| Approach | Trade-off | Outcome |
|---|---|---|
| **Server-side metrics endpoints** | The data rules live in one tested place, and the browser stays thin. This matches the brief's "a backend with one or two real API endpoints". Costs more endpoints to design and validate. | **Chosen** |
| Client-side aggregation over `GET /calls` | Fewer endpoints, and live updates fold into local state. But the rules would move into the browser, the payload grows with the data, it won't scale past the demo, and it looks like avoiding API design. | Rejected |

### 7.2 Endpoints

| Method and path | Serves | Notes |
|---|---|---|
| `GET /api/v1/metrics/outcomes-by-source` | FR-1, FR-5 | Returns the channel → campaign tree, plus `totals` for the KPI header, so the KPI header doesn't need its own endpoint |
| `GET /api/v1/metrics/volume` | FR-2 | `interval=hour\|day`. Each bucket carries `partial` and `provisional` flags. |
| `GET /api/v1/activity` | FR-3 | Activity feed, newest first; cursor-paginated (§7.3) |
| `GET /api/v1/meta` | Filters, status | Channels, campaigns, locations, the outcome list, dataset bounds, replay state and data-quality counts |
| `POST /api/v1/replay/reload` | FR-6 | The only write endpoint (§3.4). Returns the new `replayEpoch`. |
| `GET /api/v1/ws` (upgrade) | Real time | WebSocket (§6) |
| `GET /healthz` | Operations | docker-compose healthcheck |

**Common query parameters** (the metrics endpoints and the activity feed):

| Parameter | Meaning |
|---|---|
| `from`, `to` | ISO 8601 instants forming the half-open range `[from, to)`, applied to `started_at`. When present, they override `preset`. The client converts a custom calendar-date range into instants using the dashboard timezone. |
| `preset` | `7d` (the default), `30d` or `60d`. The server resolves it to whole calendar days in `tz`, ending with the day that contains `dataNow` (§9.2), so the browser never computes a range from a stale clock. |
| `source` | Repeatable. A source key: `channel`, `channel/campaign_id` or `channel/none` (§8). |
| `outcome` | Repeatable. One of `booked`, `qualified_lead`, `not_qualified`, `missed`, `voicemail`, `pending`. Narrows counts, volume buckets and activity entries. **Rates and budget per booking ignore it** and are computed over every outcome in the date and source selection (FR-4). Otherwise filtering to `booked` would show a 100% booking rate. The metrics service therefore computes counts on the outcome-filtered set, and rates on the set filtered only by date and source. |
| `q` | Free-text search (FR-4a). A case-insensitive substring match on campaign name, channel, location name, tracking number and call ID. It narrows counts and rates alike, just as `source` does. |
| `tz` | IANA zone name used for bucketing and for "last 7 days". The client sends the browser's zone by default (§9). |

**One filter function.** The selection (`from`, `to`, `source`, `outcome`, `q`) is applied by a single shared function in `api/src/contracts/`:
- On the **server**, the metrics service loads the calls in the date range from SQLite, then applies the function in TypeScript before aggregating. At 5,000 calls that's trivial, and it means there's no second implementation in SQL.
- In the **browser**, the same function decides whether a live `call.upserted` event matches the current selection.

To support this, `CallDto` carries `campaignName` and `locationName` alongside the IDs.

**Response envelope.** Every response has the form `{ "meta": { asOf, dataNow, replayEpoch, seq, provisionalFrom, replayState }, "data": … }`. Here `seq` is the event high-water mark the client uses to line up its snapshot with the socket (§6.3).

**Errors and validation.** Every query parameter is validated with a schema at the edge. A failure returns `400` with an RFC 9457 `application/problem+json` body that lists the invalid parameters. Unknown routes return `404` in the same format. The server is Express 5, which forwards rejected promises from `async` handlers to the error middleware.

### 7.3 The activity feed

Late outcomes arrive 24–72 h after a call. In a feed sorted by call start time, those calls would sit far below the visible rows, and a call turning into a booking would happen off-screen. **The feed therefore lists activity, newest first by update time.** It was chosen because it costs little and gives users clear, up-to-date information.

- **Entries** come from `call_events` rows that changed a call's business fields (§4.2 rule 4). Re-sent rows never appear. There are two kinds:
  - **New call:** source, campaign, location, duration, and the outcome, or *pending*.
  - **Outcome arrived:** "Call from 2 days ago → **booked**, $450", linked to the original call.
- **Order and paging.** Ordered by `seq` descending. Rows are applied in `updated_at` order, so this is update-time order. The cursor is the last `seq` seen.
- **Filters** match the call's **current** state, using the same filters as the charts. Filtering on `booked` shows both the call's arrival (when it was still pending) and the moment it became a booking.
- **Live updates.** Each `call.upserted` message becomes an entry at the top. The client keeps the most recent 100 entries.
  - **Range echo.** Each activity page returns the resolved range (`from`, `to`), so the browser can match live events against it. For preset ranges the live end is open-ended, because the range end moves with `dataNow`.
  - **Following the call's current state.** When an update makes a call stop matching the filters, its entries leave the feed. When an outcome arrives for a call that isn't in the feed but now matches, the client quietly refetches the feed.
- **Trade-off.** One call can appear twice, so the two kinds of entry are worded and styled differently.

| Approach | Trade-off | Outcome |
|---|---|---|
| **Activity feed by update time** | Outcome resolutions are visible as they happen, and the feed always shows the freshest change. Costs one extra entry type. | **Chosen** |
| Calls by start time, updated in place | Familiar, but late outcomes update rows that are off-screen. | Rejected |
| Calls by start time, plus notifications | Resolutions are visible but transient, and a burst of them gets noisy. | Rejected |

---

## 8. Marketing source

**Definition: a two-level hierarchy, channel then campaign.**

- **Channel** (`marketing_channel`, 6 values) is always present, and it always matches the campaign's channel in `campaigns.csv`.
- **Campaign** (12 values) is missing for 144 calls. Those calls come in on tracking numbers +1-555-0190 to 0199, and each of those numbers takes calls from several channels (organic 63, direct 47, referral 22, paid search 12). Their campaign **is not inferred** from the tracking number.
- **"No campaign"** is a row under each channel that has untracked calls, keyed `channel/none`. Together those rows hold $15,138 of booked revenue, which would otherwise be lost or put under the wrong channel.

**Display.** FR-1 shows 6 channel rows by default. Expanding a channel shows its campaigns and, where present, its "No campaign" row. Differences in booking rate are real at both levels in this dataset, so both are worth showing.

| Approach | Trade-off | Outcome |
|---|---|---|
| **Channel, drilling down to campaign** | 6 rows are easy to compare, and campaigns are one click away. Untracked calls stay under the right channel. | **Chosen** |
| Campaign only | More detail, but loses channel totals, and one "No campaign" bucket mixes four channels. | Rejected |
| Channel only | Simplest, but hides campaign differences, which are what a manager acts on. | Rejected |
| Switch between channel and campaign | Both levels available, but no roll-up between them. | Rejected |

---

## 9. Time semantics

### 9.1 Dashboard timezone

**Charts are drawn in the viewer's browser timezone by default, and a selector offers the five office zones plus UTC.** The API accepts any IANA zone through `tz`, so tests and screenshots can name a zone explicitly. Timestamps are stored and transmitted in UTC.

| Approach | Trade-off | Outcome |
|---|---|---|
| **Browser zone, with a selector** | Matches how a manager thinks about "today", and the API stays reproducible. Costs one selector, and screenshots differ by viewer. | **Chosen** |
| One fixed business zone | Every viewer sees the same thing, but it's wrong for a manager in another zone. | Rejected |
| UTC | No conversion, but hourly activity shows from 11:00 to 03:00, and US evening calls land on the next day. | Rejected |
| Each office's local time | Good for hour-of-day patterns, but a timeline would mix different moments in one bucket. Hour-of-day differences are noise in this data anyway. | Rejected |

### 9.2 Rules

- **"Now" is `dataNow` for ranges and `asOf` for the provisional window (§3.1), never the wall clock.** The dataset's own "now" is 2026-10-30T02:22:51Z, and the wall clock is weeks later. Anchoring to the wall clock would show an empty dashboard.
- **"Last 7 days"** means the 7 calendar days in the dashboard timezone ending with the day that contains `dataNow`. The range runs from local midnight six days before that day, up to `dataNow`. The hourly and daily views cover the same range.
- **Partial buckets.** Any bucket that ends after `dataNow` is flagged `partial` and drawn as such. There's no special case for any particular date.
- **The "Oct 30" partial day is a UTC artefact.** The last call starts at 02:22Z on Oct 30, which is 19:22 Pacific on Oct 29. The 9 calls dated Oct 30 in UTC are all Oct 29 evening calls at Central, Mountain or Pacific offices. In any US zone the dataset ends with Oct 29 as "today", which is partial only because it's the current day.
- **Hourly labels.** On the hourly view the axis ticks show `HH:mm`. The tooltip and the table view show the full local date and time, because hourly labels repeat across the days of the range.
- **Real timezone conversion.**
  - Buckets are computed from local midnights and hours using IANA zone rules (Luxon), never fixed offsets or 24-hour steps. A 25-hour day at the end of daylight saving time (Nov 1, 2026) is therefore handled correctly.
  - `America/Phoenix` doesn't observe daylight saving time.
  - The whole dataset falls within US daylight saving time.
- **Where bucketing happens.** In the TypeScript metrics service. SQLite has no IANA timezone support, and doing it in TypeScript also makes it straightforward to unit-test.
- **Weekly shape.** Sundays average about 25 calls and Saturdays about 63, against 90–107 on weekdays. That's normal and is not flagged as an anomaly.

### 9.3 How the replay lines up

`REPLAY_START` (12:00Z) is 08:00 Eastern on Oct 29. The replay therefore plays out the last US business day, from the morning until the dataset ends that evening, Pacific time. The 7-day charts start full, and the "today" bucket grows as the replay runs.

---

## 10. Metrics

### 10.1 Definitions

Every metric counts **calls**, meaning distinct `call_id`s using their current state as of `asOf`, never CSV rows. Each one is computed in the server's metrics service and returned by the API.

| Metric | Definition | Notes |
|---|---|---|
| Calls | Calls with `started_at` in the range | Volume includes pending calls |
| Pending | Calls with no outcome yet | Shown as its own column, never dropped |
| Answer rate | `answered` ÷ calls | Unanswered calls are exactly `missed` + `voicemail` |
| **Booking rate** | `booked` ÷ (calls − pending) | The headline rate. See §10.2. |
| Qualified rate ("calls that matter") | (`booked` + `qualified_lead`) ÷ (calls − pending) | Same denominator as booking rate |
| Revenue | Sum of `revenue_usd` over booked calls | Present only on booked calls |
| Est. budget per booking | Σ `daily_budget_usd` × days in range ÷ `booked`, over campaigns with a budget above $0 | "Days in range" is the fractional length of `[from, min(to, dataNow))`, so days after the data ends never add budget. **It's a budget, not actual spend:** it assumes the full daily budget was spent. Shown as n/a for organic, direct and "No campaign". **Scope:** the budget sum covers campaigns with a budget above $0 that pass the source filter (all of them when no source filter is set), and the bookings are the booked calls from those same campaigns within the rate set. It is n/a when that budget sum is 0, when nothing is booked, or while a text search is active, because a per-campaign budget can't be apportioned to a free-text match. |

### 10.2 Why booking rate excludes pending calls

Over the provisional last 3 days, each candidate definition reads lower than its eventual value:

| Definition | As of "now" | Final | Gap |
|---|---|---|---|
| Booked ÷ all calls | 21.2% | 24.2% | −3.0 pts |
| **Booked ÷ calls with a known outcome** | 23.1% | 24.5% | **−1.4 pts** |
| Booked ÷ answered calls with a known outcome | 30.0% | 31.2% | −1.2 pts |

**Decision: booked ÷ calls with a known outcome.** It gives the most accurate basis for financial decisions:

- It's a full-funnel measure. Calls nobody answered still count against the source that generated them, which matters because a paid source pays for those calls too.
- Of the full-funnel definitions, it's the least distorted by late outcomes.
- It uses the same base as budget per booking, so rate and cost tell a consistent story.

The answered-only rate measures something else (how often a conversation becomes a booking), and it hides the cost of missed calls. It was not chosen.

### 10.3 Uncertainty

Over the default 7 days, campaign rows have 15–112 calls each, and 5 of the 13 rows have fewer than 30. At n=20, a 25% rate has a 95% interval of about 11–47%.

**Decision: show n, show an interval, and flag low samples.**

- **The API returns each rate as an object:** `{ value, n, ciLow, ciHigh, lowSample, provisional }`.
- **Interval.** A Wilson 95% score interval, chosen because it stays sensible near 0% and 100% and at small n.
- **Display.** Each rate is shown with a whisker for the interval, and a tooltip of the form "23% (95% CI 18–29%), n = 112".
- **Low sample.** A rate with n < 30 is greyed and labelled "low sample".
- **Wider windows.** Date presets (7, 30 and 60 days, plus a custom range) make it easy to look over a longer period.
- **No noise-based views.** Agent, location, hour-of-day and weekday breakdowns are not shown, because their differences are statistically indistinguishable from chance in this data.

### 10.4 The outcomes-by-source table

FR-1 is presented in an **Angular Material table** (`mat-table`). It's the main data view on the page.

- **Reloads.** The KPI header and the table stay mounted while a new query loads (marked `aria-busy`), so expansion and sort survive a filter change. The skeleton appears only before the first load, and an error replaces the table.
- **Rows.** One row per channel. A channel row expands to show its campaign rows and, where present, its "No campaign" row, indented beneath it. Expansion state is kept per channel while the page is open.
- **Columns.**
  - Source.
  - Calls.
  - Booked, Qualified lead, Not qualified, Missed, Voicemail, Pending (counts).
  - Booking rate: the value, a small inline whisker drawn in CSS for the 95% interval, and n.
  - Qualified rate and answer rate.
  - Revenue.
  - Est. budget per booking.
- **Rate cells.** A rate with n < 30 is greyed and labelled "low sample". A rate whose range overlaps the provisional window carries a "provisional" badge. The tooltip reads "23% (95% CI 18–29%), n = 112".
- **Sorting** (`MatSort`) on every numeric column. Channels are sorted, and campaigns are sorted within their channel, so the hierarchy is never broken.
- **Footer row** with totals, which match the KPI header.
- **Small screens.** Below 600 px the table shows only Source, Calls, Booking rate and Revenue. From 600 px up every column shows, and where they don't fit the table scrolls sideways inside its own box with a sticky Source column. In the default 7-day view all 13 columns fit at 1440 px; a longer range (larger counts) or an expanded campaign with a long name can make the table scroll sideways inside its box, with Source fixed.
- **Accessibility.** Expand and collapse are buttons with `aria-expanded`. The whisker has a text alternative (the tooltip text). The outcome counts are plain numbers, so nothing relies on colour alone.

---

## 11. Architecture

### 11.1 Component view

This diagram is also the source of the **architecture-diagram deliverable**. The diagrams are kept as Mermaid in this document, which renders on GitHub and is versioned with the design. They're exported to PNG and PDF with mermaid-cli for the upload, and re-exported whenever this section changes.

```mermaid
flowchart LR
  USER(["Marketing manager<br/>(browser)"])

  subgraph EXT["External systems"]
    CSV[("challenge-docs CSVs<br/>calls · campaigns · locations")]
    PROD["Production only:<br/>call-tracking webhooks or queue"]
  end

  subgraph WEB["web container"]
    NGINX["nginx<br/>static files + reverse proxy"]
    subgraph SPA["Angular SPA"]
      SVC["services/<br/>ApiService · LiveStreamService · DashboardQuery (URL state)"]
      PAGE["pages/dashboard"]
      CMP["components/<br/>top bar + search · filters panel · filters drawer ·<br/>KPI header · source table · volume chart ·<br/>activity feed · replay control"]
    end
  end

  subgraph API["api container: Node.js + Express 5 (TypeScript)"]
    SRC["CallEventSource port<br/>CsvReplaySource + simulated clock"]
    ING["Ingestion service<br/>validate · order-safe upsert · content hash"]
    MET["Metrics service<br/>rates · intervals · tz buckets"]
    REST["REST /api/v1<br/>metrics · activity · meta · replay/reload"]
    WS["WebSocket hub<br/>/api/v1/ws"]
    REPO["Repositories"]
  end

  subgraph DATA["Data layer"]
    DB[("SQLite<br/>call_events · calls ·<br/>campaigns · locations")]
  end

  USER --> NGINX
  NGINX --> SPA
  CSV --> SRC
  PROD -. "future" .-> SRC
  SRC --> ING --> REPO --> DB
  ING -- "call.upserted" --> WS
  REST --> MET --> REPO
  REST -- "reload" --> SRC
  SVC -- "HTTP /api/v1/*" --> NGINX
  SVC <-->|"WebSocket /api/v1/ws"| NGINX
  NGINX -- "proxy" --> REST
  NGINX -- "proxy (Upgrade)" --> WS
  SVC --> PAGE --> CMP
```

The data model (ERD) and the late-outcome sequence diagram are in §12. They are design artefacts, not the architecture deliverable.

### 11.2 Documentation deliverables

- **`README.md`** is the only README. It holds the run instructions and the decision summary the brief asks for: what was built, trade-offs, what we'd do with more time, what was left out, and the `/cost` total. The baseline's separate "AUTHOR_README" is dropped.
- **AI corrections log.** The README keeps a running log of places where AI output was wrong, and how each was caught. This prepares for the review's "Working with AI" segment.
- **`author-dev-docs/prompt_examples.md`** holds curated prompts that show how the agentic work was directed.

---

## 12. Data model

### 12.1 Entities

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
    string timezone "IANA zone"
  }
  CALL {
    string call_id PK
    datetime started_at "UTC"
    datetime ended_at "UTC"
    int duration_seconds
    string caller_number_hash
    string tracking_number
    string campaign_id FK "null = No campaign"
    string marketing_channel "always set"
    string location_id FK
    boolean answered
    string outcome "null = pending"
    decimal revenue_usd "booked only"
    string agent_id "nullable"
    datetime updated_at "latest applied row"
    string content_hash "business fields only"
    int last_seq "latest event that changed it"
  }
  CALL_EVENT {
    int seq PK "monotonic stream cursor"
    string call_id FK
    datetime updated_at
    string content_hash
    string change "created, outcome_resolved, updated, unchanged"
    text payload "raw CSV row"
  }
```

- **`CALL_EVENT`** is the append-only log (§4.2). Rows with `change = unchanged` (re-sends) are kept for auditing, but never shown in the activity feed or broadcast. The feed reads the events whose `change` is not `unchanged`.
- **`CALL`** is the current-state projection that the metrics service queries.
- **Replay state** (clock, `replayEpoch`, running or finished) lives in memory, not in the database. A reload reseeds the database from the CSVs, so nothing about the replay needs to survive a restart.
- **Rejected rows** are counted in memory by reason and exposed through `/meta`.
- **Indexes.** `CALL(started_at)`, `CALL(marketing_channel, campaign_id)`, `CALL_EVENT(call_id)`.

### 12.2 A late outcome, end to end

```mermaid
sequenceDiagram
  participant R as CsvReplaySource (simulated clock)
  participant I as Ingestion service
  participant DB as SQLite
  participant H as WebSocket hub
  participant B as Browser (Angular)
  R->>I: row for call X: outcome=booked, updated_at = call end + 48 h
  I->>I: validate, compute content hash
  I->>DB: append CALL_EVENT (seq = 4211, change = outcome_resolved)
  I->>DB: upsert CALL where incoming updated_at is newer
  I->>H: call.upserted {seq 4211, change outcome_resolved}
  H-->>B: message (seq 4211 > snapshot high-water mark)
  B->>B: add "Outcome arrived" entry to the top of the activity feed
  B->>B: auditTime(250 ms), then refetch /metrics/* (switchMap)
```

---

## 13. Repository structure

**Layout: two apps.** `api/` is the backend. `web/` is the Angular frontend, and its `pages/`, `components/` and `services/` directories sit where the Angular CLI expects them.

All four required code directories exist, a reviewer can understand the layout at a glance, and the tooling needs no custom configuration. The trade-off is that the three frontend directories are nested inside `web/src/app/` rather than sitting at the repo root.

```text
.
├── api/                              Backend: Node.js + Express 5, TypeScript
│   ├── src/
│   │   ├── contracts/                Shared DTOs, message types and the filter function.
│   │   │                             Dependency-free; web imports it as @contracts/*.
│   │   ├── ingestion/                CSV loader, row schema, ingestion service, content hash
│   │   ├── replay/                   CallEventSource port, CsvReplaySource, simulated clock, reload
│   │   ├── repositories/             SQLite access (call_events, calls, reference data)
│   │   ├── services/                 Metrics, activity, timezone bucketing, Wilson intervals
│   │   ├── http/                     Express app, REST handlers, zod validation, problem+json errors
│   │   ├── realtime/                 WebSocket hub: subscribe and resync, heartbeat
│   │   └── server.ts
│   ├── test/fixtures/                Small hand-written CSVs for edge cases
│   ├── package.json
│   └── Dockerfile
├── web/                              Frontend: Angular SPA
│   ├── src/
│   │   ├── app/
│   │   │   ├── pages/dashboard/      dashboard page: .ts, .html, .scss, .spec.ts
│   │   │   ├── components/<name>/    one folder per component: .ts, .spec.ts, template, styles
│   │   │   │                         (filters-panel, filters-drawer, kpi-header, source-table,
│   │   │   │                          volume-chart, activity-feed, replay-control)
│   │   │   └── services/             api, live-stream, dashboard-query (URL state): each .ts + .spec.ts
│   │   ├── main.ts
│   │   ├── index.html
│   │   └── styles.scss
│   ├── nginx.conf
│   ├── package.json
│   └── Dockerfile
├── author-dev-docs/                  Design documents, prompt examples
├── challenge-docs/                   CSV data. The brief (.docx) is git-ignored.
├── compose.yaml
└── README.md
```

- **One package per app.** `api/` and `web/` each have their own `package.json` and lockfile, so each Docker image installs only what it needs. The root has no build of its own; the placeholder `src/index.ts`, root `tsconfig.json` and root `package.json` build script are removed at scaffold time.
- **Shared contracts.** `api/src/contracts/` has no dependency on Node or Express, so it compiles in both apps. The `web` tsconfig maps `@contracts/*` to it, and the `web` Docker build uses the repo root as its build context so it can see the contracts.
- **The two `services/` directories** are unambiguous in context. `api/src/services/` holds backend domain services, and `web/src/app/services/` holds Angular injectables.

| Approach | Trade-off | Outcome |
|---|---|---|
| **`api/` + `web/src/app/{pages,components,services}`** | Conventional, needs no custom CLI configuration, and is clear at a glance. The required directories are nested. | **Chosen** |
| All four at the root, plus a `web/` shell | Literal compliance, but fights the CLI's defaults, and mixes frontend and backend at the root. | Rejected |
| All four at the root, shell inside `pages/` | No extra directory, but bootstrap files in `pages/` are surprising, and it needs the heaviest custom configuration. | Rejected |

---

## 14. Testing strategy

**Runner: Vitest for both `api` and `web`.** It's the Angular CLI's default for new projects, so it needs no extra builder. It gives one runner, one configuration style and one assertion API across the repo, with native TypeScript and ESM support. The baseline's choice of Jest was dropped, because on the Angular side it sits outside the CLI's default path.

**Testing effort follows risk.** Wrong numbers come from ingestion and metrics, so that's where most of the tests go. There's no coverage-percentage target.

| Layer | Tool | What it covers |
|---|---|---|
| Ingestion (unit) | Vitest + hand-written CSV fixtures | The newest `updated_at` wins whatever the file order. A re-send changes nothing and broadcasts nothing. A late outcome moves a call from pending to booked. A row later than the clock isn't visible. Invalid rows are rejected and counted. Channel/campaign consistency is checked. |
| Ingestion (property) | Vitest + fast-check | Applying any permutation of an event log produces the same final `calls` state. |
| Metrics (unit) | Vitest | The outcome filter narrows counts but leaves rates and budget per booking unchanged; booking rate uses calls with a known outcome; pending counts in volume but not in rates; Wilson intervals at small n and at 0%/100%; the low-sample flag at n < 30; budget per booking with fractional days and n/a for $0 budgets; "No campaign" rows sit under the right channel. |
| Time (unit) | Vitest | Hourly and daily buckets in several zones, including Phoenix; the "last 7 days" range; the `partial` flag on buckets ending after `dataNow`; `dataNow` stops at the last call start while `asOf` keeps running; budget days stop at `dataNow`; a 25-hour day at the end of daylight saving time. |
| API | Vitest + supertest | Query validation, `400` problem+json errors, the response envelope (`asOf`, `dataNow`, `replayEpoch`, `seq`, `provisionalFrom`), the reload endpoint bumping `replayEpoch`. |
| Real time | Vitest + `ws` client | The `subscribe` handshake; `resync: replay` against `resync: snapshot`; the `seq` high-water-mark rule (no gaps, no duplicates); `replay.reloaded` reaching every client. |
| Components | Vitest (Angular CLI) | The two activity entry types; provisional and low-sample styling; the reload button disabled while in flight; the connection-status indicator; the filters panel emitting changes; the filters drawer applying only on Apply, with Clear all resetting; the source table's expand/collapse and sorting within a channel. |
| URL state | Vitest | `dashboard-query` parses and serialises every filter, rejects invalid values, and round-trips; search writes `q` 300 ms after typing stops. |
| End to end | **One Playwright smoke test** | Against `docker compose up`: the dashboard renders with data, an activity entry arrives over the WebSocket through nginx, and RELOAD DATA SET clears and refills the feed. |

**Why exactly one end-to-end test.** Unit, API and socket tests can't catch wiring failures: nginx proxying, the WebSocket upgrade, or the containers talking to each other. Those are also the most demo-critical paths. One smoke test covers them for about an hour of work. A full browser suite would take time away from the core features within a 2–3 day timebox.

---

## 15. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Frontend framework | **Angular.** The version is whatever `ng new` installs at scaffold time, recorded in `web/package.json`. | See §15.1 |
| Rendering | Client-side only, no SSR | An internal dashboard gains nothing from SEO, and server rendering would complicate the browser-only WebSocket. |
| State | **RxJS only, with no Angular signal APIs.** Services expose Observables, backed by `BehaviorSubject` where they hold state. Templates read state through the `async` pipe (with `@let`). Components use `@Input()`/`@Output()` decorators and `@ViewChild()` queries. The URL holds the filter selection (§2.1). Not used: `signal`, `computed`, `effect`, `toSignal`/`toObservable`, `input()`/`output()`/`model()`, signal queries, `resource`/`httpResource`. | One reactive model throughout. The dashboard is driven by streams (socket, URL filters, throttled refreshes), and RxJS covers view state too. Mixing in a second model would add conversions back and forth without benefit here. |
| Change detection | Zoneless (the default since Angular v21). All view state reaches templates through the `async` pipe, which calls `markForCheck` and so schedules change detection. No component field is updated directly from a subscription. | No Zone.js. The `async` pipe and template event bindings are the documented zoneless triggers, so the RxJS-only model works without workarounds. |
| UI kit | Angular Material | Accessible, functional components quickly. The brief doesn't ask for pixel-perfect. |
| Main data view | **Angular Material table** (`mat-table` + `MatSort`) for outcomes by source (§10.4). Whiskers and outcome-mix cells are inline CSS. | A sortable, accessible table is the clearest way to compare sources across many metrics. |
| Charts | **ngx-echarts (Apache ECharts 5+)** for call volume over time. The chart is lazy-loaded (`@defer`), so the charting library isn't in the first download. | Decal patterns give hatched provisional buckets that also work for colour-blind users. Strong time axes and an ARIA mode. Costs a larger bundle and a configuration-object API, which the deferred load keeps out of the initial bundle. |
| Build | Angular CLI (esbuild; Vite is used internally, only as the development server) | Vite isn't a separate choice in an Angular project. |
| Backend | Node.js (current LTS, version pinned in the Dockerfile) + **Express 5** + TypeScript | Small and familiar. Express 5 forwards rejected promises from `async` handlers to the error middleware. |
| Real time | `ws` on the server, `rxjs/webSocket` on the client | §6 |
| Validation | zod schemas in `api/src/http/` (server only). `api/src/contracts/` stays dependency-free: TypeScript types and pure functions only. | The `web` build imports the contracts from outside its own package, and can't resolve the API's `node_modules`. Keeping the contracts dependency-free avoids that, and the server is the only place that must validate untrusted input. |
| Time | Luxon | IANA timezone rules via `Intl`; §9 |
| Database (demo) | SQLite, in memory, via `better-sqlite3`. The built-in `node:sqlite` is an alternative if it's stable in the pinned Node version; that's checked at scaffold time. | No operations work, real SQL including UPSERT, and far more than enough for 5,000 calls. Reseeded on every boot and reload. |
| Tests | Vitest, supertest, fast-check, Playwright | §14 |
| Containers | Docker + Docker Compose | §16 |

### 15.1 Why Angular

1. **Productivity within the timebox.** Angular is the framework I build in fastest and most reliably. With 2–3 days for a working, tested, end-to-end submission, that outweighs any marginal advantage of another framework.
2. **RxJS fits a live dashboard.** The dashboard is a composition of streams: WebSocket events, filter changes from the URL and throttled HTTP refreshes. In Angular, RxJS is first-class, and with the `async` pipe it carries view state too.
3. **Built-in structure.** Dependency injection, HttpClient, the CLI and its default Vitest setup give a consistent architecture that someone else can work in.

**Alternative considered: React.** Its ecosystem is larger, with charting options such as Recharts. But the advantages usually cited, SSR and SEO through Next.js, don't apply to an internal dashboard. And it would be slower for me in this timebox. The baseline's arguments about Reactive Forms and auth tokens were dropped: the dashboard's only form is the filter panel, and authentication is out of scope.

---

## 16. Deployment (demo)

`docker compose up` starts two containers. Only `web` publishes a port.

| Service | Image | Details |
|---|---|---|
| `api` | Multi-stage Node build: compile TypeScript, then a runtime stage with production dependencies only | Runs as the non-root `node` user. Healthcheck: `GET /healthz` every 5 s after a 10 s start period, so `web` starts within seconds of the API being ready. Reads the CSVs from a read-only bind mount (`./challenge-docs` → `/data`). SQLite is in memory, so there's no volume. |
| `web` | Multi-stage: Angular production build, then an unprivileged nginx image | Serves the SPA, with fallback to `index.html`. Proxies `/api/` to `api` and `/api/v1/ws` with `Upgrade`/`Connection` headers and a long read timeout. The upstream connect time is bounded at 3 s, so an API that is down produces error states promptly instead of hanging. Starts after `api` reports healthy. |

- **One origin.** The browser only talks to nginx (`http://localhost:8080`), so no CORS configuration is needed.
- **Configuration** through environment variables with defaults in `compose.yaml`: `REPLAY_START`, `REPLAY_SPEED`, `PROVISIONAL_HOURS` (default 72), `DATA_DIR`, `LOG_LEVEL`. The whole environment is validated at startup, `LOG_LEVEL` included, and an invalid value is a fatal log line and exit code 1.
- **Lifecycle.** A dataset that fails to load logs at fatal level with the error and exits 1. On `SIGTERM` or `SIGINT` the API logs one line, stops the replay, closes the WebSocket hub and then the HTTP server. If that hasn't finished after 5 s it logs the timeout and exits 1, and a second signal exits 1 at once. A replay tick that keeps failing is logged once, then at most every 10 s with a count of the errors suppressed in between, and once the ticks succeed again a single line reports any count not yet logged.
- **Portability.** Official multi-architecture base images, so x86-64 and ARM64 hosts work. Native modules are built inside the image, and `.dockerignore` excludes `node_modules`, so nothing built on the Windows development machine leaks in.
- **Startup.** Loading 5,411 rows takes well under a second, so the dashboard is usable as soon as both healthchecks pass.

---

## 17. Production evolution

The demo deliberately runs as one process with in-memory data. A production version would change these things, and nothing about the ingestion rules, API contract or message contract would need to change:

| Concern | Demo | Production (AWS) |
|---|---|---|
| Event source | `CsvReplaySource` | Call-tracking webhooks → a queue (SQS or Kinesis) → an idempotent consumer implementing the same `CallEventSource` port and ingestion rules |
| Store | SQLite in memory | **PostgreSQL** (RDS or Aurora PostgreSQL). It has native IANA timezone support (`AT TIME ZONE`), so bucketing can move into SQL, plus `FILTER` clauses, and materialized views or rollup tables (hour × source × outcome) for dashboard queries. A columnar analytics store would be added only if the rollups stop being enough. |
| Real-time fan-out | One process, an in-memory hub | Several API instances behind an Application Load Balancer, which supports WebSockets, with Redis pub/sub (ElastiCache) broadcasting `call.upserted` to every instance. `seq` comes from a database sequence. |
| Tenancy and access | None (local demo) | `account_id` on every row, queries scoped per tenant, SSO/OIDC. The RELOAD DATA SET control is removed. |
| Compute | Docker Compose | ECS on Fargate for `api`; the SPA served from S3 + CloudFront |
| Observability | Structured logs, `/healthz` | Plus metrics (including the freshness SLO), tracing and alerting |

**Why PostgreSQL rather than the baseline's MySQL.** This workload is time-bucketed aggregation across timezones. PostgreSQL handles IANA zones natively. MySQL's `CONVERT_TZ` with named zones needs the timezone tables loaded, and its analytics features are thinner. Both are well supported on AWS, so the workload decides.

---

## 18. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-1 | **Freshness:** p95 under 1 s from the server applying an event to the dashboard rendering it (§5). |
| NFR-2 | **Correctness:** ingestion is idempotent and independent of order. Any permutation of the log gives the same state (§4, property test). |
| NFR-3 | **Resilience:** the socket reconnects with backoff and jitter, and resyncs without gaps or duplicates. The connection status is visible (§6). |
| NFR-4 | **Portability:** `docker compose up` works on x86-64 and ARM64 hosts with nothing installed except Docker (§16). |
| NFR-5 | **Accessibility:** WCAG 2.2 AA target. Outcome colours are always paired with labels or decal patterns. "Not qualified" and "Pending" were darkened to reach 3:1 non-text contrast against white, at the cost of weaker Missed / Not qualified separation for deuteranopes. That is acceptable because every outcome is also labelled in text. ECharts' ARIA mode is on. The volume chart has a "view as table" toggle (the source breakdown is already a table). All controls work from the keyboard. |
| NFR-6 | **Responsive layout:** designed for desktop first (1280 px and wider), usable on tablets and phones. The top bar with search is sticky at every width. The filter panel is a sticky sidebar from 1024 px up. Below that it becomes a **Filters** button that opens the filter drawer, so filters never take over a small screen. |
| NFR-7 | **Security basics:** every input is validated, and there's exactly one write endpoint. No secrets in the repo: `.env` files are git-ignored, and the Claude API key is never committed. Same-origin through nginx, so no CORS. A dependency audit runs before submission. |
| NFR-8 | **Observability:** structured JSON logs with request IDs, `/healthz`, and a development-only readout of observed push latency (p95 against 1 s and 200 ms). |

---

## 19. Out of scope

| Item | Why |
|---|---|
| Authentication, authorization, multi-tenancy | A single-user local demo. §17 describes the production approach. |
| Call recordings, transcripts, AI-derived conversation signals | The core of conversation intelligence, but the dataset contains none of it. |
| Editing or annotating calls | The dashboard is read-only, apart from the demo-only reload. |
| Alerts and notifications | They need thresholds and delivery channels the brief doesn't specify. A "more time" item. |
| Real ad-spend integrations | Budget is used as a clearly labelled proxy. |
| Agent, location, hour-of-day and weekday breakdowns | The differences are statistically indistinguishable from chance in this data, so presenting them as insights would mislead. |
| Generating synthetic calls after the replay ends | It would dilute the real patterns. RELOAD DATA SET covers demos (§3.5). A "more time" item. |
| Horizontal scaling of the WebSocket fan-out | One instance is enough for the demo. §17 describes how it would scale. |
| Persistence across restarts | Data is reseeded from the CSVs on boot and on reload. |
| Server-side rendering, internationalisation, multiple currencies | No SEO need. English and USD only. |

---

## 20. Assumptions and open questions

**Assumptions** (also recorded in the README):

1. **"Now" comes from the data, never the wall clock.** Ranges are anchored to `dataNow`, which stops at the dataset's last call start. The replay clock (`asOf`) keeps running so that late outcomes can arrive.
2. **Budget × days approximates spend**, and it's always labelled as an estimate.
3. **"Marketing source" is channel, then campaign.** Calls on untracked numbers are never attributed to a campaign.
4. **"Calls that matter" are booked plus qualified leads.**
5. **Outcomes arrive within 72 h of a call.** The longest observed lag is 71.6 h, and the window is configurable (`PROVISIONAL_HOURS`).
6. **One shared replay is acceptable.** One presenter at a time, and RELOAD DATA SET affects every open dashboard.

**Open questions for the review:**

1. **Can an outcome change after it's set,** for example booked to cancelled? The ingestion rules already handle it (the newer row wins, and the `change` would be `updated`). But the feed wording assumes outcomes only ever resolve, so it would need an "Outcome changed" entry type.
2. **Would real spend data be available** from ad platforms? It would replace the budget estimate in budget per booking.

---

## 21. Phase plan

**Order: the required feature first, then real time.**
- **Phase 3** puts the brief's one hard requirement on screen, end to end.
- **Phase 4** follows immediately with real time. That's the riskiest piece technically, and "real-time" is in the brief's title. Building it before volume and filters means a slip later costs those features, not the thing the dashboard is named for.
- **The KPI header comes in phase 3,** even though it's P1. Its totals come from the same endpoint as the source table, so it costs almost nothing extra.

| Phase | Scope | Done when |
|---|---|---|
| 0 | Scaffold `api/` and `web/`, Vitest in both, `compose.yaml` with nginx proxying and `/healthz` | `docker compose up` serves a page showing the API is healthy |
| 1 | Ingestion and data model: CSV loading, validation, `call_events` and `calls`, order-safe upsert, content hash, simulated clock with `asOf` and `dataNow` | All ingestion and property tests pass |
| 2 | Metrics API: `outcomes-by-source` (tree, totals, intervals, low-sample and provisional flags), `/meta`, validation and errors | API tests pass |
| 3 | Dashboard v1: page layout (top bar, sidebar slot), the Material source table with drill-down, sorting and interval whiskers, plus the KPI header | **FR-1 works end to end on real data** |
| 4 | Real time: replay, WebSocket hub (subscribe handshake, resync by `seq` or snapshot, heartbeat, backpressure guard), `/activity` and the activity feed, metric refresh, RELOAD DATA SET | Feed and charts move; a reload resets every client; the Playwright smoke test passes |
| 5 | Volume over time: `/metrics/volume`, partial and provisional (hatched) buckets, in the browser's timezone | Timezone and DST tests pass, including Phoenix |
| 6 | Filters panel and drawer (date presets and custom range, source, outcome, timezone), search (`q`), and filter state in the URL | The rules in FR-4 and FR-4a hold on every widget, and the drawer works on mobile |
| 7 | Polish: accessibility, responsive layout, empty, loading and error states | The accessibility checklist passes |
| 8 | Deliverables: README decision summary, diagram export, `/cost` totals, AI corrections log, prompt examples | The brief's deliverables checklist is complete |

**If the timebox overruns.** Phases are completed in order. The **only pre-approved simplification** is dropping the timezone selector UI: charts then use the browser's timezone, and the API keeps its `tz` parameter. Everything else in this document is a commitment, including:

- resync by `seq`;
- the backpressure guard;
- the interval whiskers;
- the property test;
- the provisional and low-sample flags.

Any other cut is a scope decision, and is recorded in the README under "What I intentionally left out".

---

## Decision log

| Finding | Decision | Rationale |
|---|---|---|
| C1 Scope | The required feature (outcomes by source) plus all three of the brief's ideas (volume over time, live feed, filters) and a KPI header. A repeat-caller view is a stretch goal. | All of these use data we already have, and the live feed is the visible proof that the dashboard is real-time. Each item is labelled required, chosen or own addition, so the scope decisions are clearly ours. |
| C2 Real-time source | Replay `calls.csv` on a simulated clock at 60× from 2026-10-29 12:00Z. Stop at the end. A **RELOAD DATA SET** button restarts the replay. | Every number shown is real data, and the presenter controls when the replay runs, so a demo works at any time. Looping confuses viewers, and synthetic data dilutes the real patterns. |
| C3 Data correctness | Validate rows at the boundary; keep an append-only `call_events` log and a `calls` current-state table; only newer rows overwrite; a content hash decides whether a change is broadcast; pending is a real state. Include the last 72 h in rates, but flag it as provisional. | The dataset is an update log with late, re-sent and out-of-order rows. Late outcomes only arrive on answered calls, so recent rates read low under any denominator (23.1% against 24.5% over the last 3 days). Flagging keeps all the data visible and shows the manager which part to trust less. |
| C4 Carried-over text | Write this document from scratch. "Message Deletion" is gone. The baseline's undefined "search bar" was later given a real job: FR-4a, in the sticky top bar. | Leftovers from other projects suggest defaults rather than deliberate decisions, and the repo is public. |
| M1 Latency | The commitment is a freshness SLO: p95 under 1 s from the server applying an event to the dashboard rendering it, measured with `emittedAt`. Data latency of up to 72 h is stated plainly. The original 200 ms target is kept as a design note, and observed p95 is reported against both thresholds. | The cited study doesn't support 200 ms, and as written the target was untestable and trivially met. For a manager acting on days of data, late outcomes matter more than push delay. |
| M2 Transport | WebSocket (`ws` + `rxjs/webSocket`), with a versioned message contract, a `subscribe` handshake to resume after reconnecting, a `seq` high-water mark on REST responses so snapshot and stream fit together, ping/pong plus a client-side liveness timer, and backoff with jitter. | It fits the RxJS-centred frontend, and a two-way channel allows an explicit resume handshake and server-side filtered subscriptions later. The cost, building our own reconnect and resume logic, is accepted and specified. |
| M3 API | Aggregate on the server: two metrics endpoints (outcomes by source, including KPI totals; volume), an activity feed, `/meta`, the reload endpoint, the WebSocket and `/healthz`. Shared filter parameters, a common response envelope, and problem+json errors. | The data rules live in one tested service, and the browser stays thin. This matches the brief's scope guidance. |
| M3 follow-up: feed | An **activity feed** ordered by update time: "New call" and "Outcome arrived" entries, with re-sent rows excluded, and filters matching the call's current state. | It costs little and gives users clear, up-to-date information. Late outcomes land on calls 24–72 h old, so in a feed sorted by start time they would happen off-screen. |
| M4 Source | Channel, drilling down to campaign, with a "No campaign" row under each channel (`channel/none`). Campaigns are never inferred from tracking numbers. | Booking-rate differences are real at both levels. The 144 untracked calls ($15,138 booked revenue) stay under their correct channel. |
| M5 Time | Charts use the browser's timezone by default, with a selector (5 office zones plus UTC). "Last 7 days" is 7 local calendar days ending with the day containing `dataNow` (see "Builder check: now" below). Any bucket ending after `dataNow` is flagged partial. Bucketing uses IANA rules (Luxon) in the metrics service. | Matches how a manager thinks about "today" while keeping the API reproducible. The "Oct 30 partial day" turned out to be a UTC artefact, so one general rule replaces a special case. |
| M6 Metrics | Booking rate is booked ÷ calls with a known outcome, with pending shown as its own column. Qualified rate uses the same base. Estimated budget per booking is labelled as an estimate. Every rate carries n, a Wilson 95% interval and a low-sample flag (n < 30). Date presets are 7, 30 and 60 days. | It gives the most accurate basis for financial decisions: full-funnel, the least distorted by late outcomes, and consistent with cost per booking. Campaign samples over 7 days are small, so uncertainty is shown rather than hidden. |
| M7 Deliverables | One `README.md`, with no AUTHOR_README, and an AI corrections log kept as work proceeds. The architecture diagram is Mermaid in this document, exported to PNG/PDF with mermaid-cli. The ERD is kept separate. | The brief names the README. Diagrams kept as code are versioned with the design and can't silently drift. An ERD doesn't show the frontend, backend and external systems the brief asks for. |
| M8 Layout | `api/` plus `web/src/app/{pages,components,services}`. Each app has its own package and lockfile. Shared contracts live in `api/src/contracts/`, imported by web as `@contracts/*`. | All four required directories exist where the tooling expects them, and the layout is clear at a glance. Literal root-level compliance would fight the Angular CLI's defaults. |
| M9 Testing | Vitest across both apps. Testing effort follows risk (ingestion and metrics first), with fixture, property, API, real-time and component tests, plus one Playwright smoke test against `docker compose up`. | It's the CLI default and gives one runner. Wrong numbers come from ingestion and metrics. The smoke test covers the wiring that unit tests can't (nginx, WebSocket upgrade) for about an hour of work. |
| m1 Stack | Angular, led by productivity in the timebox, with RxJS fit and built-in structure as supporting reasons. Client-side rendering only. RxJS and the `async` pipe for state (see the state-management amendment below). Angular Material. **ngx-echarts** for charts. The CLI's esbuild build, with Vite not listed as a separate choice. | An honest reason that holds up under questioning. ECharts covers hatched provisional buckets (decals) and interval whiskers (custom series) without plugins. The baseline's SSR, forms and auth arguments don't apply here. |
| m2 Database and deployment | Demo: in-memory SQLite, reseeded on boot and reload; two containers with nginx on one origin; non-root users; healthchecks; multi-architecture images. Production: **PostgreSQL** on AWS, with rollups, Redis pub/sub fan-out behind an ALB, tenancy and SSO. | PostgreSQL's native IANA timezone support fits a time-bucketed workload across timezones. The production section names the decisions that actually change at scale. |
| m3 Non-functional requirements | NFR-1 to NFR-8 (§18). The sticky top bar and responsiveness are kept, with a desktop-first layout, a filter sidebar, and a drawer on narrow screens. | The baseline's items were UI and documentation requirements. Real non-functional requirements (freshness, correctness, resilience, portability, accessibility, security, observability) were missing. |
| m4 Out of scope | The list in §19, each item with a reason. "Message Deletion" is removed. | It answers the questions reviewers will actually ask. |
| m5 Data model | The ERD in §12: `CALL_EVENT` (append-only, with `seq` and a `change` type) and `CALL` (current state with `content_hash` and `last_seq`). Replay state is held in memory. | It follows directly from C3, M2 and the M3 follow-up (activity feed). No open choice. |
| m6 Assumptions | Six explicit assumptions and two open questions for the review (§20). | The brief scores clarifying questions and scope decisions. |
| m7 Wording | Resolved by writing this document from scratch. | — |
| Builder check: "now" | Two anchors. `asOf` (the replay clock) drives visibility and the provisional window. `dataNow` = min(`asOf`, the last call start) drives ranges, partial buckets and budget days. | With a single clock, a finished replay would end in three empty days that look like an outage, and budget per booking would read about 60% too high. CLAUDE.md already anchors ranges to the last call start. |
| Builder check: freshness scope | The 1 s SLO covers the whole dashboard, charts included. The refetch wait drops to `auditTime(250)` with `switchMap`. Chart "rendered" means ECharts has finished drawing. | The approved SLO says "an open dashboard". A 1 s wait would have made the charts miss it on every event. |
| Builder check: outcome filter | The outcome filter narrows counts, volume and the feed. Rates and budget per booking are always computed over every outcome in the date and source selection, with a note while the filter is active. | Applied literally, filtering to "booked" shows a 100% booking rate, which is meaningless and misleading. |
| Builder check: build order | Required feature (phase 3), then real time (phase 4), then volume (5), then filters and timezone selector (6). The only pre-approved simplification is dropping the timezone selector. | Both the brief's hard requirement and the riskiest, title-defining feature are secured early. Every other commitment stays firm, and any cut is recorded as a scope decision. |
| Amendment: state management | RxJS only, with no Angular signal APIs. `@Input`/`@Output`, the `async` pipe and `BehaviorSubject`-backed services. Zoneless change detection is kept, driven by the `async` pipe. | One reactive model throughout a stream-driven app. The `async` pipe is a documented zoneless trigger. |
| Amendment: layout and search | A sticky top bar with search plus the replay controls; a filter panel as a sidebar on desktop and a drawer on mobile; filter state in the URL. Search (`q`) is a filter like the others. | One selection drives every widget, links can be shared, and the narrow-screen behaviour from NFR-6 is met with a drawer. |
| Amendment: main data view | Outcomes by source in an Angular Material table: expandable channel rows, sorting within the hierarchy, CSS interval whiskers, a totals footer. ECharts is used for the volume chart only. | A sortable table is the clearest way to compare sources across many metrics. |
