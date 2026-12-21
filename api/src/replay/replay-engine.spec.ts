import { describe, expect, it } from 'vitest';
import { loadDataset, type CallRow, type Dataset } from '../ingestion/csv.js';
import { createCsvReplaySource } from './call-event-source.js';
import { createReplayEngine } from './replay-engine.js';
import { createSimClock } from './sim-clock.js';

const base = loadDataset('test/fixtures', 'calls.basic.csv');
const START = new Date('2026-10-29T12:00:00Z');

function row(callId: string, startedAt: string, updatedAt: string, outcome: CallRow['outcome'] = 'booked'): CallRow {
  const t = base.rows[0]!;
  return { ...t, callId, startedAt, endedAt: startedAt, updatedAt, outcome, revenueUsd: outcome === 'booked' ? 100 : null };
}

const rows: CallRow[] = [
  row('a', '2026-10-29T10:00:00Z', '2026-10-29T10:05:00Z'),           // before start
  row('b', '2026-10-29T11:00:00Z', '2026-10-29T11:05:00Z', null),     // before start, outcome pending
  row('b', '2026-10-29T11:00:00Z', '2026-10-29T12:30:00Z'),           // late outcome in (12:00, 13:00]
  row('c', '2026-10-29T12:10:00Z', '2026-10-29T12:15:00Z'),           // created in window
  row('c', '2026-10-29T12:10:00Z', '2026-10-29T12:45:00Z'),           // re-send, identical content
  row('d', '2026-10-30T02:22:51Z', '2026-10-30T02:30:00Z'),           // last call started
  row('e', '2026-10-29T20:00:00Z', '2026-10-30T09:00:00Z'),           // updated after the last start
];
const dataset: Dataset = { ...base, rows };

function setup() {
  let now = 1_000_000;
  const engine = createReplayEngine({ dataset, start: START, speed: 60, provisionalHours: 72, realNow: () => now });
  engine.boot();
  return { engine, advance: (ms: number) => { now += ms; } };
}

describe('sim clock', () => {
  it('advances start + elapsed * speed and resets', () => {
    let now = 5;
    const c = createSimClock(START, 60, () => now);
    now += 60_000;
    expect(c.asOf().toISOString()).toBe('2026-10-29T13:00:00.000Z');
    c.reset();
    expect(c.asOf().toISOString()).toBe('2026-10-29T12:00:00.000Z');
  });
});

describe('csv replay source', () => {
  it('sorts by updatedAt then callId and reports the last call start', () => {
    const src = createCsvReplaySource([row('z', '2026-10-01T00:00:00Z', '2026-10-02T00:00:00Z'), row('y', '2026-10-03T00:00:00Z', '2026-10-02T00:00:00Z'), row('x', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z')]);
    expect(src.rowsSorted().map((r) => r.callId)).toEqual(['x', 'y', 'z']);
    expect(src.lastCallStartedAt()).toBe('2026-10-03T00:00:00Z');
    expect(createCsvReplaySource([]).lastCallStartedAt()).toBeNull();
  });
});

describe('replay engine', () => {
  it('boot applies only rows with updatedAt <= start', () => {
    const { engine } = setup();
    expect(engine.repos().calls.count()).toBe(2);
    expect(engine.snapshot()).toMatchObject({ asOf: '2026-10-29T12:00:00.000Z', replayEpoch: 1, state: 'replaying' });
  });

  it('tick applies (12:00, 13:00] after 60s real time and hides the re-send', () => {
    const { engine, advance } = setup();
    const seen: string[] = [];
    engine.onEvent((e) => seen.push(e.call.callId));
    advance(60_000);
    const out = engine.tick();
    expect(engine.snapshot().asOf).toBe('2026-10-29T13:00:00.000Z');
    expect(out.map((e) => [e.call.callId, e.change])).toEqual([['c', 'created'], ['b', 'outcome_resolved']]);
    expect(seen).toEqual(['c', 'b']);
    expect(engine.tick()).toEqual([]);
  });

  it('dataNow stops at the last call start while asOf advances; provisionalFrom = asOf - 72h', () => {
    const { engine, advance } = setup();
    advance(15 * 3600_000 / 60); // asOf 2026-10-30T03:00Z
    engine.tick();
    const s = engine.snapshot();
    expect(s.asOf).toBe('2026-10-30T03:00:00.000Z');
    expect(s.dataNow).toBe('2026-10-30T02:22:51.000Z');
    expect(s.provisionalFrom).toBe('2026-10-27T03:00:00.000Z');
    expect(Date.parse(s.dataNow)).toBeLessThanOrEqual(Date.parse(s.asOf));
  });

  it('dataNow equals asOf before the last call starts', () => {
    const { engine } = setup();
    expect(engine.snapshot().dataNow).toBe('2026-10-29T12:00:00.000Z');
  });

  it('finishes once, freezes asOf at the last updatedAt, and stops advancing', () => {
    const { engine, advance } = setup();
    let fired = 0;
    engine.onFinished(() => { fired += 1; });
    advance(24 * 3600_000 / 60);
    engine.tick();
    advance(10_000_000);
    engine.tick();
    engine.tick();
    expect(fired).toBe(1);
    const s = engine.snapshot();
    expect(s.state).toBe('finished');
    expect(s.asOf).toBe('2026-10-30T09:00:00.000Z');
    expect(s.dataNow).toBe('2026-10-30T02:22:51.000Z');
    advance(1_000_000);
    expect(engine.snapshot().asOf).toBe('2026-10-30T09:00:00.000Z');
  });

  it('reload bumps the epoch, restarts clock and seq, and fires onReloaded; finish fires again', () => {
    const { engine, advance } = setup();
    let reloaded = 0; let fired = 0;
    engine.onReloaded(() => { reloaded += 1; });
    engine.onFinished(() => { fired += 1; });
    advance(24 * 3600_000 / 60);
    engine.tick();
    const oldRepos = engine.repos();
    engine.reload();
    const s = engine.snapshot();
    expect(reloaded).toBe(1);
    expect(s).toMatchObject({ replayEpoch: 2, asOf: '2026-10-29T12:00:00.000Z', state: 'replaying' });
    expect(s.seq).toBe(2);
    expect(engine.repos()).not.toBe(oldRepos);
    expect(engine.repos().calls.count()).toBe(2);
    advance(24 * 3600_000 / 60);
    engine.tick();
    expect(fired).toBe(2);
  });

  it('starts at initialEpoch when given, so a restarted process never reuses an earlier epoch', () => {
    const engine = createReplayEngine({
      dataset, start: START, speed: 60, provisionalHours: 72, realNow: () => 1_000_000, initialEpoch: 1_798_000_000,
    });
    engine.boot();
    expect(engine.snapshot().replayEpoch).toBe(1_798_000_000);
    engine.reload();
    expect(engine.snapshot().replayEpoch).toBe(1_798_000_001);
  });

  it('onFinished and onReloaded unsubscribes stop their listeners', () => {
    const { engine, advance } = setup();
    let finished = 0; let reloaded = 0;
    const offFinished = engine.onFinished(() => { finished += 1; });
    const offReloaded = engine.onReloaded(() => { reloaded += 1; });
    offFinished();
    offReloaded();
    advance(24 * 3600_000 / 60);
    engine.tick();
    engine.reload();
    advance(24 * 3600_000 / 60);
    engine.tick();
    expect(finished).toBe(0);
    expect(reloaded).toBe(0);
    expect(engine.snapshot().state).toBe('finished');
  });

  it('unsubscribe stops delivery', () => {
    const { engine, advance } = setup();
    let n = 0;
    const off = engine.onEvent(() => { n += 1; });
    off();
    advance(60_000);
    engine.tick();
    expect(n).toBe(0);
  });
});

describe('replay engine with an empty calls file', () => {
  const empty = loadDataset('test/fixtures', 'calls.empty.csv');

  it('boots, reports finished immediately, and freezes asOf at the replay start', () => {
    let fired = 0;
    const engine = createReplayEngine({ dataset: empty, start: START, speed: 60, provisionalHours: 72, realNow: () => 1_000_000 });
    engine.onFinished(() => { fired += 1; });
    engine.boot();
    expect(engine.snapshot()).toMatchObject({
      asOf: START.toISOString(), dataNow: START.toISOString(), seq: 0, state: 'finished',
    });
    engine.tick();
    engine.tick();
    expect(fired).toBe(1);
  });

  it('keeps asOf frozen when the real clock moves on', () => {
    let now = 1_000_000;
    const engine = createReplayEngine({ dataset: empty, start: START, speed: 60, provisionalHours: 72, realNow: () => now });
    engine.boot();
    now += 3_600_000;
    expect(engine.snapshot().asOf).toBe(START.toISOString());
  });

  it('freezes at the later of the last updatedAt and the replay start', () => {
    const early = { ...base, rows: [row('a', '2026-10-01T00:00:00Z', '2026-10-01T00:05:00Z')] };
    const engine = createReplayEngine({ dataset: early, start: START, speed: 60, provisionalHours: 72, realNow: () => 1_000_000 });
    engine.boot();
    expect(engine.snapshot()).toMatchObject({ state: 'finished', asOf: START.toISOString() });
  });
});
