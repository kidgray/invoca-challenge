import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadDataset, type CallRow } from '../ingestion/csv.js';
import { createDatabase } from './db.js';
import { createRepos } from './repos.js';

const FIXTURES = fileURLToPath(new URL('../../test/fixtures', import.meta.url));

function setup() {
  const data = loadDataset(FIXTURES, 'calls.basic.csv');
  const repos = createRepos(createDatabase());
  repos.reference.insertAll(data.campaigns, data.locations);
  return { data, ...repos };
}

const row = (over: Partial<CallRow> = {}): CallRow => ({
  callId: 'c_x', startedAt: '2026-09-01T12:00:00Z', endedAt: '2026-09-01T12:05:00Z',
  durationSeconds: 300, callerNumberHash: 'h_1', trackingNumber: '+1-555-0100',
  campaignId: 'cmp_01', channel: 'paid_search', locationId: 'loc_02', answered: true,
  outcome: 'booked', revenueUsd: 100, agentId: 'agt_01', updatedAt: '2026-09-01T12:06:00Z', ...over,
});

describe('reference repo', () => {
  it('stores and looks up campaigns and locations', () => {
    const { data, reference } = setup();
    expect(reference.campaigns()).toEqual(data.campaigns);
    expect(reference.locations()).toEqual(data.locations);
    expect(reference.campaignById('cmp_01')?.name).toBe(data.campaigns[0]?.name);
    expect(reference.locationById('loc_02')?.locationId).toBe('loc_02');
    expect(reference.campaignById('nope')).toBeUndefined();
    expect(reference.locationById('nope')).toBeUndefined();
  });
});

describe('calls repo', () => {
  it('round-trips every field through insert and get', () => {
    const { calls } = setup();
    const r = row();
    calls.insert(r, 'hash1', 7);
    expect(calls.get('c_x')).toEqual({ ...r, contentHash: 'hash1', lastSeq: 7 });
    expect(calls.count()).toBe(1);
    expect(calls.get('missing')).toBeUndefined();
  });

  it('round-trips nulls and pending outcome', () => {
    const { calls } = setup();
    const r = row({ callId: 'c_n', campaignId: null, outcome: null, revenueUsd: null, agentId: null, answered: false });
    calls.insert(r, 'h', 1);
    expect(calls.get('c_n')).toEqual({ ...r, contentHash: 'h', lastSeq: 1 });
  });

  it('update replaces the row; a null seq leaves last_seq unchanged', () => {
    const { calls } = setup();
    calls.insert(row({ outcome: null, revenueUsd: null }), 'h1', 3);
    calls.update(row({ outcome: 'booked' }), 'h2', null);
    expect(calls.get('c_x')).toMatchObject({ outcome: 'booked', contentHash: 'h2', lastSeq: 3 });
    calls.update(row({ outcome: 'missed', revenueUsd: null }), 'h3', 9);
    expect(calls.get('c_x')).toMatchObject({ outcome: 'missed', contentHash: 'h3', lastSeq: 9 });
    expect(calls.count()).toBe(1);
  });

  it('listStartedBetween is half-open and joins names', () => {
    const { calls } = setup();
    calls.insert(row({ callId: 'a', startedAt: '2026-09-01T10:00:00Z' }), 'h', 1);
    calls.insert(row({ callId: 'b', startedAt: '2026-09-01T11:00:00Z', campaignId: null }), 'h', 2);
    calls.insert(row({ callId: 'c', startedAt: '2026-09-01T12:00:00Z' }), 'h', 3);
    const list = calls.listStartedBetween('2026-09-01T10:00:00Z', '2026-09-01T12:00:00Z');
    expect(list.map((c) => c.callId)).toEqual(['a', 'b']);
    expect(list[0]?.campaignName).toBe('Search - Brand Terms');
    expect(list[0]?.locationName).toEqual(expect.any(String));
    expect(list[1]?.campaignName).toBeNull();
  });

  it('toDto maps a null outcome to pending', () => {
    const { calls } = setup();
    expect(calls.toDto(row({ outcome: null, revenueUsd: null })).outcome).toBe('pending');
  });
});

describe('events repo', () => {
  it('append returns increasing seq and maxSeq tracks it', () => {
    const { events } = setup();
    expect(events.maxSeq()).toBe(0);
    expect(events.append(row(), 'h', 'created')).toBe(1);
    expect(events.append(row(), 'h', 'unchanged')).toBe(2);
    expect(events.maxSeq()).toBe(2);
  });

  it('activity excludes unchanged, newest first, honours the cursor and limit', () => {
    const { events } = setup();
    events.append(row({ callId: 'a' }), 'h', 'created');
    events.append(row({ callId: 'b' }), 'h', 'unchanged');
    events.append(row({ callId: 'c', updatedAt: '2026-09-02T00:00:00Z' }), 'h', 'outcome_resolved');
    const all = events.activity(null, 10);
    expect(all.map((e) => e.seq)).toEqual([3, 1]);
    expect(all[0]).toMatchObject({ at: '2026-09-02T00:00:00Z', payload: { callId: 'c' } });
    expect(events.activity(3, 10).map((e) => e.seq)).toEqual([1]);
    expect(events.activity(null, 1).map((e) => e.seq)).toEqual([3]);
  });

  it('since returns only events after the cursor, in order, including unchanged', () => {
    const { events } = setup();
    events.append(row({ callId: 'a' }), 'h', 'created');
    events.append(row({ callId: 'b' }), 'h', 'updated');
    events.append(row({ callId: 'c' }), 'h', 'unchanged');
    const rows = events.since(1, 10);
    expect(rows.map((e) => [e.seq, e.change, e.callId])).toEqual([[2, 'updated', 'b'], [3, 'unchanged', 'c']]);
    expect(rows[0]?.payload).toEqual(row({ callId: 'b' }));
    expect(events.since(1, 1)).toHaveLength(1);
  });
});

describe('createDatabase', () => {
  it('returns an independent database each time', () => {
    const a = createRepos(createDatabase());
    const b = createRepos(createDatabase());
    a.events.append(row(), 'h', 'created');
    expect(b.events.maxSeq()).toBe(0);
  });
});
