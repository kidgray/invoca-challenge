import type { CallDto, ChangeKind } from '../contracts/domain.js';
import type { Dataset } from '../ingestion/csv.js';
import { createIngestor } from '../ingestion/ingest.js';
import { createDatabase, type Db } from '../repositories/db.js';
import { createRepos, type Repos } from '../repositories/repos.js';
import { createCsvReplaySource } from './call-event-source.js';
import { createSimClock } from './sim-clock.js';

export type ReplayState = 'replaying' | 'finished';
export interface AppliedEvent { seq: number; change: Exclude<ChangeKind, 'unchanged'>; call: CallDto }
export interface ReplayEngine {
  boot(): void;
  tick(): AppliedEvent[];
  reload(): void;
  snapshot(): { asOf: string; dataNow: string; provisionalFrom: string; replayEpoch: number; seq: number; state: ReplayState };
  repos(): Repos;
  onEvent(listener: (e: AppliedEvent) => void): () => void;
  onFinished(listener: () => void): () => void;
  onReloaded(listener: () => void): () => void;
}

const HOUR_MS = 3_600_000;

function subscribe<T extends (...a: never[]) => void>(set: Set<T>, listener: T): () => void {
  set.add(listener);
  return () => { set.delete(listener); };
}

export function createReplayEngine(opts: {
  dataset: Dataset; start: Date; speed: number; provisionalHours: number; realNow: () => number;
  /** First replayEpoch (default 1). Production passes a boot-unique value so clients detect a restart. */
  initialEpoch?: number;
}): ReplayEngine {
  const source = createCsvReplaySource(opts.dataset.rows);
  const rows = source.rowsSorted();
  const lastStarted = source.lastCallStartedAt();
  // With no calls there is no 'last call', so dataNow follows asOf instead of an infinite bound.
  const lastStartedMs = lastStarted === null ? Number.POSITIVE_INFINITY : Date.parse(lastStarted);
  const clock = createSimClock(opts.start, opts.speed, opts.realNow);

  let db!: Db;
  let repos!: Repos;
  let ingestor!: ReturnType<typeof createIngestor>;
  let cursor = 0;
  let epoch = opts.initialEpoch ?? 1;
  let frozenAsOfMs: number | null = null;
  let finishedFired = false;

  const eventListeners = new Set<(e: AppliedEvent) => void>();
  const finishedListeners = new Set<() => void>();
  const reloadedListeners = new Set<() => void>();

  const finished = (): boolean => cursor >= rows.length;
  const asOfMs = (): number => frozenAsOfMs ?? clock.asOf().getTime();

  // Applies every unapplied row with updatedAt <= limit, in order.
  const applyThrough = (limitMs: number): AppliedEvent[] => {
    const applied: AppliedEvent[] = [];
    while (cursor < rows.length) {
      const row = rows[cursor]!;
      if (Date.parse(row.updatedAt) > limitMs) break;
      cursor += 1;
      const result = ingestor.ingest(row);
      // Re-sends (change 'unchanged') are logged but never surface (design §4.2).
      if (result.change !== 'unchanged' && result.call) {
        applied.push({ seq: result.seq, change: result.change, call: result.call });
      }
    }
    return applied;
  };

  const freezeIfFinished = (): void => {
    if (finished() && frozenAsOfMs === null) {
      // A clock past the end of the data means nothing and would keep moving provisionalFrom. Never freeze
      // before the replay start, which an empty or already-past dataset would otherwise do (design §3.2).
      const lastUpdatedMs = rows.length ? Date.parse(rows[rows.length - 1]!.updatedAt) : Number.NEGATIVE_INFINITY;
      frozenAsOfMs = Math.max(lastUpdatedMs, opts.start.getTime());
    }
  };

  const boot = (): void => {
    db = createDatabase();
    repos = createRepos(db);
    ingestor = createIngestor(db, repos);
    cursor = 0;
    frozenAsOfMs = null;
    finishedFired = false;
    repos.reference.insertAll(opts.dataset.campaigns, opts.dataset.locations);
    applyBoot();
  };
  const applyBoot = (): void => {
    db.transaction(() => { applyThrough(opts.start.getTime()); })();
    freezeIfFinished();
  };

  const tick = (): AppliedEvent[] => {
    const applied = finished() ? [] : applyThrough(clock.asOf().getTime());
    freezeIfFinished();
    for (const e of applied) for (const l of [...eventListeners]) l(e);
    if (finished() && !finishedFired) {
      finishedFired = true;
      for (const l of [...finishedListeners]) l();
    }
    return applied;
  };

  return {
    boot,
    tick,
    reload(): void {
      clock.reset();
      epoch += 1;
      boot();
      for (const l of [...reloadedListeners]) l();
    },
    snapshot() {
      const asOf = asOfMs();
      const dataNow = Math.min(asOf, lastStartedMs);
      return {
        asOf: new Date(asOf).toISOString(),
        dataNow: new Date(dataNow).toISOString(),
        provisionalFrom: new Date(asOf - opts.provisionalHours * HOUR_MS).toISOString(),
        replayEpoch: epoch,
        seq: repos.events.maxSeq(),
        state: finished() ? 'finished' : 'replaying',
      };
    },
    repos: () => repos,
    onEvent: (l) => subscribe(eventListeners, l),
    onFinished: (l) => subscribe(finishedListeners, l),
    onReloaded: (l) => subscribe(reloadedListeners, l),
  };
}
