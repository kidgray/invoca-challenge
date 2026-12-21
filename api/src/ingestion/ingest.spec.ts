import { fileURLToPath } from 'node:url';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createDatabase } from '../repositories/db.js';
import { createRepos } from '../repositories/repos.js';
import { contentHash } from './content-hash.js';
import { loadDataset, type CallRow } from './csv.js';
import { createIngestor } from './ingest.js';
import { callRowSchema } from './row-schema.js';

const FIXTURES = fileURLToPath(new URL('../../test/fixtures', import.meta.url));
const data = loadDataset(FIXTURES, 'calls.basic.csv');
const rows = data.rows;
const callIds = [...new Set(rows.map((r) => r.callId))];

function setup() {
  const db = createDatabase();
  const repos = createRepos(db);
  repos.reference.insertAll(data.campaigns, data.locations);
  return { repos, ingestor: createIngestor(db, repos) };
}

function finalState(input: CallRow[]) {
  const { repos, ingestor } = setup();
  for (const r of input) ingestor.ingest(r);
  return callIds.map((id) => {
    const stored = repos.calls.get(id);
    if (!stored) return undefined;
    const { contentHash: _h, lastSeq: _s, ...business } = stored;
    return business;
  });
}

const base: CallRow = {
  callId: 'c_x', startedAt: '2026-09-01T12:00:00Z', endedAt: '2026-09-01T12:05:00Z',
  durationSeconds: 300, callerNumberHash: 'h_1', trackingNumber: '+1-555-0100',
  campaignId: 'cmp_01', channel: 'paid_search', locationId: 'loc_02', answered: true,
  outcome: null, revenueUsd: null, agentId: 'agt_01', updatedAt: '2026-09-01T12:06:00Z',
};

describe('contentHash', () => {
  it('ignores updatedAt only', () => {
    expect(contentHash({ ...base, updatedAt: '2027-01-01T00:00:00Z' })).toBe(contentHash(base));
    expect(contentHash({ ...base, outcome: 'booked' })).not.toBe(contentHash(base));
    expect(contentHash(base)).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('ingest rules', () => {
  it('created for an unknown call, with last_seq = seq', () => {
    const { repos, ingestor } = setup();
    const r = ingestor.ingest(base);
    expect(r.change).toBe('created');
    expect(r.call?.callId).toBe('c_x');
    expect(r.call?.outcome).toBe('pending');
    expect(repos.calls.get('c_x')?.lastSeq).toBe(r.seq);
  });

  it('late outcome gives created then outcome_resolved', () => {
    const { repos, ingestor } = setup();
    const [first, second] = rows.filter((r) => r.callId === 'c_000002');
    expect(ingestor.ingest(first!).change).toBe('created');
    const r = ingestor.ingest(second!);
    expect(r.change).toBe('outcome_resolved');
    expect(r.call?.outcome).toBe('booked');
    expect(repos.calls.get('c_000002')?.outcome).toBe('booked');
    expect(repos.calls.get('c_000002')?.lastSeq).toBe(r.seq);
  });

  it('a re-send is unchanged, advances updatedAt, keeps last_seq', () => {
    const { repos, ingestor } = setup();
    const [first, second] = rows.filter((r) => r.callId === 'c_000003');
    const a = ingestor.ingest(first!);
    expect(a.change).toBe('created');
    const b = ingestor.ingest(second!);
    expect(b.change).toBe('unchanged');
    expect(b.call).toBeNull();
    const stored = repos.calls.get('c_000003')!;
    expect(stored.updatedAt).toBe(second!.updatedAt);
    expect(stored.lastSeq).toBe(a.seq);
  });

  it('out-of-order rows: newer first, older is unchanged and ignored', () => {
    const { repos, ingestor } = setup();
    const [older, newer] = rows.filter((r) => r.callId === 'c_000004')
      .sort((x, y) => x.updatedAt.localeCompare(y.updatedAt));
    expect(ingestor.ingest(newer!).change).toBe('created');
    const r = ingestor.ingest(older!);
    expect(r.change).toBe('unchanged');
    expect(r.call).toBeNull();
    expect(repos.calls.get('c_000004')?.outcome).toBe('booked');
    expect(repos.calls.get('c_000004')?.updatedAt).toBe(newer!.updatedAt);
  });

  it('an equal updatedAt is unchanged', () => {
    const { ingestor } = setup();
    ingestor.ingest(base);
    expect(ingestor.ingest({ ...base, outcome: 'booked' }).change).toBe('unchanged');
  });

  it('a newer row with another difference is updated', () => {
    const { repos, ingestor } = setup();
    ingestor.ingest({ ...base, outcome: 'missed' });
    const r = ingestor.ingest({ ...base, outcome: 'booked', revenueUsd: 5, updatedAt: '2026-09-02T00:00:00Z' });
    expect(r.change).toBe('updated');
    expect(r.call?.outcome).toBe('booked');
    expect(repos.calls.get('c_x')?.lastSeq).toBe(r.seq);
  });

  it('every ingest appends exactly one event', () => {
    const { repos, ingestor } = setup();
    rows.forEach((r, i) => {
      ingestor.ingest(r);
      expect(repos.events.maxSeq()).toBe(i + 1);
    });
    expect(repos.calls.count()).toBe(callIds.length);
  });

  it('final state is independent of arrival order', () => {
    fc.assert(fc.property(fc.shuffledSubarray(rows, { minLength: rows.length }), (perm) => {
      expect(finalState(perm)).toEqual(finalState(rows));
    }));
  });
});

describe('timestamp precision (design §4.2)', () => {
  const raw = {
    callId: 'c_x', startedAt: '2026-09-01T12:00:00Z', endedAt: '2026-09-01T12:05:00Z', durationSeconds: '300',
    callerNumberHash: 'h_1', trackingNumber: '+1-555-0100', campaignId: 'cmp_01', channel: 'paid_search',
    locationId: 'loc_02', answered: 'true', outcome: '', revenueUsd: '', agentId: 'agt_01', updatedAt: '2026-09-01T12:06:00Z',
  };

  it('normalises every timestamp to one precision', () => {
    const row = callRowSchema.parse({ ...raw, updatedAt: '2026-09-01T12:06:00.5Z' });
    expect(row.updatedAt).toBe('2026-09-01T12:06:00.500Z');
    expect(row.startedAt).toBe('2026-09-01T12:00:00.000Z');
  });

  it('orders a fractional-second update after the same second without a fraction', () => {
    const { repos, ingestor } = setup();
    const whole = callRowSchema.parse({ ...raw, updatedAt: '2026-09-01T12:06:00Z' });
    const fractional = callRowSchema.parse({ ...raw, outcome: 'booked', revenueUsd: '100', updatedAt: '2026-09-01T12:06:00.500Z' });
    ingestor.ingest(whole);
    expect(ingestor.ingest(fractional).change).toBe('outcome_resolved');
    expect(repos.calls.get('c_x')?.outcome).toBe('booked');
    // The older whole-second row arriving late must not win.
    expect(ingestor.ingest(whole).change).toBe('unchanged');
    expect(repos.calls.get('c_x')?.outcome).toBe('booked');
  });
});
