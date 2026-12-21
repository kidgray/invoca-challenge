import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from './app.js';
import { bootTestEngine } from '../../test/helpers.js';
import { loadDataset } from '../ingestion/csv.js';
import { createReplayEngine } from '../replay/replay-engine.js';
import type { AppDeps } from './app.js';

const app = () => request(createApp(bootTestEngine().deps));
const base = '/api/v1/metrics/outcomes-by-source';

describe('GET /api/v1/meta', () => {
  it('returns reference data and a full response meta', async () => {
    const res = await app().get('/api/v1/meta');
    expect(res.status).toBe(200);
    expect(res.body.data.channels).toHaveLength(6);
    expect(res.body.data.campaigns).toHaveLength(12);
    expect(res.body.data.dataset).toEqual({ firstCallAt: '2026-09-01T12:08:16.000Z', lastCallAt: '2026-09-01T16:07:19.000Z' });
    expect(res.body.data.dataQuality).toEqual({ rowsRead: 9, rowsRejected: {} });
    expect(res.body.data.replay).toEqual({ start: '2026-09-01T14:30:00Z', speed: 60 });
    for (const k of ['asOf', 'dataNow', 'replayEpoch', 'seq', 'provisionalFrom', 'replayState']) {
      expect(res.body.meta).toHaveProperty(k);
    }
    expect(res.body.meta.replayEpoch).toBe(1);
  });
});

describe('GET /api/v1/metrics/outcomes-by-source', () => {
  it('returns 200 with totals', async () => {
    const res = await app().get(`${base}?tz=America/New_York`);
    expect(res.status).toBe(200);
    expect(res.body.data.totals.level).toBe('total');
    expect(res.body.data.tz).toBe('America/New_York');
  });

  it('accepts repeated source/outcome and explicit range, ignores unknown keys', async () => {
    const res = await app().get(
      `${base}?from=2026-09-01T00:00:00Z&to=2026-09-02T00:00:00Z&source=paid_search&source=social/cmp_04&outcome=booked&q=a&zzz=1`,
    );
    expect(res.status).toBe(200);
    expect(res.body.data.from).toBe('2026-09-01T00:00:00.000Z');
  });

  const bad: [string, string, string][] = [
    ['from=banana&to=2026-10-29T00:00:00Z', 'from', 'unparseable from'],
    ['to=banana&from=2026-10-29T00:00:00Z', 'to', 'unparseable to'],
    ['tz=Mars/Base', 'tz', 'unknown zone'],
    ['source=tv', 'source', 'unknown source'],
    ['source=paid_search,social', 'source', 'comma-joined source'],
    ['outcome=won', 'outcome', 'unknown outcome'],
    ['from=2026-10-29T00:00:00Z', 'to', 'from without to'],
    ['to=2026-10-29T00:00:00Z', 'from', 'to without from'],
    ['from=2026-10-30T00:00:00Z&to=2026-10-29T00:00:00Z', 'from', 'from after to'],
    ['preset=90d', 'preset', 'unknown preset'],
    [`q=${'x'.repeat(101)}`, 'q', 'q too long'],
  ];
  it.each(bad)('400 for %s names %s (%s)', async (qs, name) => {
    const res = await app().get(`${base}?${qs}`);
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body.invalidParams[0].name).toBe(name);
    expect(res.body.status).toBe(400);
  });
});

describe('GET /api/v1/metrics/volume', () => {
  it('defaults to day and accepts hour', async () => {
    const day = await app().get('/api/v1/metrics/volume?tz=UTC');
    expect(day.status).toBe(200);
    expect(day.body.data.interval).toBe('day');
    const hour = await app().get('/api/v1/metrics/volume?interval=hour&from=2026-09-01T00:00:00Z&to=2026-09-01T06:00:00Z');
    expect(hour.status).toBe(200);
    expect(hour.body.data.buckets).toHaveLength(6);
  });

  it('400 for interval=week naming interval', async () => {
    const res = await app().get('/api/v1/metrics/volume?interval=week');
    expect(res.status).toBe(400);
    expect(res.body.invalidParams[0].name).toBe('interval');
  });

  it('400 naming to for a range over 366 days, so one request cannot allocate millions of buckets', async () => {
    const res = await app().get('/api/v1/metrics/volume?interval=hour&from=0001-01-01T00:00:00Z&to=9999-12-31T00:00:00Z');
    expect(res.status).toBe(400);
    expect(res.body.invalidParams[0].name).toBe('to');
    expect(res.body.invalidParams[0].reason).toContain('366');
  });

  it('accepts a range of exactly 366 days', async () => {
    const res = await app().get('/api/v1/metrics/volume?from=2025-01-01T00:00:00Z&to=2026-01-02T00:00:00Z');
    expect(res.status).toBe(200);
  });

  it('400 for shared selection errors too', async () => {
    const res = await app().get('/api/v1/metrics/volume?tz=Mars/Base');
    expect(res.status).toBe(400);
    expect(res.body.invalidParams[0].name).toBe('tz');
  });
});

describe('response meta', () => {
  it.each(['/api/v1/meta', base, '/api/v1/metrics/volume'])('%s has dataNow <= asOf', async (path) => {
    const res = await app().get(path);
    expect(Date.parse(res.body.meta.dataNow)).toBeLessThanOrEqual(Date.parse(res.body.meta.asOf));
  });
});

// A replay engine whose real clock the test controls, so late rows can be applied.
function liveApp() {
  const dataset = loadDataset('test/fixtures', 'calls.basic.csv');
  let now = 1_000_000;
  const engine = createReplayEngine({
    dataset, start: new Date('2026-09-01T14:30:00Z'), speed: 60, provisionalHours: 72, realNow: () => now,
  });
  engine.boot();
  const starts = dataset.rows.map((r) => r.startedAt).sort();
  const deps: AppDeps = {
    engine, dataQuality: { rowsRead: dataset.rowsRead, rejected: dataset.rejected },
    dataset: { firstCallAt: starts[0]!, lastCallAt: starts[starts.length - 1]! },
    replay: { start: '2026-09-01T14:30:00Z', speed: 60 },
  };
  return {
    engine, api: request(createApp(deps)),
    finish: () => { now += 3_000_000; engine.tick(); }, // 50 simulated hours: past every updated_at
  };
}

describe('GET /api/v1/activity', () => {
  type Entry = { seq: number; kind: string; at: string; call: { callId: string; outcome: string } };
  const entriesOf = (res: request.Response): Entry[] => res.body.data.entries;

  it('lists newest first, never shows the re-send, and shows event-time state', async () => {
    const { api, finish } = liveApp();
    finish();
    const res = await api.get('/api/v1/activity');
    expect(res.status).toBe(200);
    const entries = entriesOf(res);
    const seqs = entries.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => b - a));
    expect(entries.filter((e) => e.call.callId === 'c_000003')).toHaveLength(1);
    const c2 = entries.filter((e) => e.call.callId === 'c_000002');
    expect(c2.map((e) => [e.kind, e.call.outcome])).toEqual([['outcome_arrived', 'booked'], ['new_call', 'pending']]);
    expect(c2[0]!.at).toBe('2026-09-03T09:00:00.000Z');
    expect(res.body.data.nextCursor).toBeNull();
    expect(res.body.meta.replayEpoch).toBe(1);
  });

  it('filters by current state: outcome=booked returns both entries of a late-resolved call', async () => {
    const { api, finish } = liveApp();
    finish();
    const res = await api.get('/api/v1/activity?outcome=booked');
    const ids = entriesOf(res).map((e) => `${e.call.callId}:${e.kind}`);
    expect(ids).toEqual(expect.arrayContaining([
      'c_000002:new_call', 'c_000002:outcome_arrived', 'c_000004:new_call', 'c_000004:outcome_arrived', 'c_000001:new_call',
    ]));
    expect(ids.some((i) => i.startsWith('c_000003') || i.startsWith('c_000005'))).toBe(false);
    const pending = entriesOf(res).find((e) => e.call.callId === 'c_000002' && e.kind === 'new_call');
    expect(pending?.call.outcome).toBe('pending');
  });

  it('pages with before and limit, keeping the cursor only while more may exist', async () => {
    const { api, finish } = liveApp();
    finish();
    const all = entriesOf(await api.get('/api/v1/activity')).map((e) => e.seq);
    const p1 = await api.get('/api/v1/activity?limit=3');
    expect(entriesOf(p1).map((e) => e.seq)).toEqual(all.slice(0, 3));
    expect(p1.body.data.nextCursor).toBe(all[2]);
    const p2 = await api.get(`/api/v1/activity?limit=3&before=${p1.body.data.nextCursor}`);
    expect(entriesOf(p2).map((e) => e.seq)).toEqual(all.slice(3, 6));
    const last = await api.get(`/api/v1/activity?limit=${all.length}`);
    expect(last.body.data.nextCursor).toBeNull();
  });

  it('echoes the resolved selection range so live events can be matched against it', async () => {
    const res = await app().get('/api/v1/activity?preset=7d&tz=America/New_York');
    expect(res.status).toBe(200);
    // dataNow 2026-09-01T14:30Z is Sep 1 in New York, so 7d is [Aug 26, Sep 2) local (EDT, UTC-4).
    expect(res.body.meta.dataNow).toBe('2026-09-01T14:30:00.000Z');
    expect(res.body.data.from).toBe('2026-08-26T04:00:00.000Z');
    expect(res.body.data.to).toBe('2026-09-02T04:00:00.000Z');
  });

  it('skips non-matching calls to find the newest match (paging across batches is pinned in activity.spec.ts)', async () => {
    const { api, finish } = liveApp();
    finish();
    const res = await api.get('/api/v1/activity?source=organic&limit=1');
    expect(entriesOf(res)).toHaveLength(1);
    expect(entriesOf(res)[0]!.call.callId).toBe('c_000004');
  });

  it.each([['limit=0', 'limit'], ['limit=201', 'limit'], ['limit=abc', 'limit'], ['before=0', 'before'], ['before=x', 'before'], ['tz=Mars/Base', 'tz']])(
    '400 for %s names %s', async (qs, name) => {
      const res = await app().get(`/api/v1/activity?${qs}`);
      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
      expect(res.body.invalidParams.map((p: { name: string }) => p.name)).toContain(name);
    });
});

describe('POST /api/v1/replay/reload', () => {
  it('bumps the epoch and is visible in the next response meta', async () => {
    const a = app();
    const res = await a.post('/api/v1/replay/reload');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ replayEpoch: 2 });
    const meta = await a.get('/api/v1/meta');
    expect(meta.body.meta.replayEpoch).toBe(2);
  });

  it('is not routable with GET', async () => {
    const res = await app().get('/api/v1/replay/reload');
    expect(res.status).toBe(404);
  });
});

describe('an empty calls file', () => {
  const empty = () => request(createApp(bootTestEngine({ calls: 'calls.empty.csv' }).deps));

  it('answers /meta, the outcomes and the volume metrics', async () => {
    const meta = await empty().get('/api/v1/meta');
    expect(meta.status).toBe(200);
    expect(meta.body.data.dataQuality).toEqual({ rowsRead: 0, rowsRejected: {} });
    expect(meta.body.meta.replayState).toBe('finished');
    const outcomes = await empty().get(`${base}?tz=America/New_York`);
    expect(outcomes.status).toBe(200);
    expect(outcomes.body.data.totals.calls).toBe(0);
    const volume = await empty().get('/api/v1/metrics/volume?tz=America/New_York');
    expect(volume.status).toBe(200);
  });
});
