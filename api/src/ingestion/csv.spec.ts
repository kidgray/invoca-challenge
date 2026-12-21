import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadDataset } from './csv.js';

const fixtures = fileURLToPath(new URL('../../test/fixtures/', import.meta.url));
const realDir = fileURLToPath(new URL('../../../challenge-docs/', import.meta.url));

describe('loadDataset', () => {
  it('loads reference data', () => {
    const ds = loadDataset(fixtures, 'calls.basic.csv');
    expect(ds.campaigns).toHaveLength(12);
    expect(ds.locations).toHaveLength(8);
    expect(ds.campaigns[0]).toEqual({
      campaignId: 'cmp_01', name: 'Search - Brand Terms', channel: 'paid_search', dailyBudgetUsd: 150,
    });
    expect(ds.locations[5]).toEqual({
      locationId: 'loc_06', name: 'Canyon Office', timezone: 'America/Phoenix',
    });
  });

  it('parses types in file order, keeping every update row', () => {
    const ds = loadDataset(fixtures, 'calls.basic.csv');
    expect(ds.rowsRead).toBe(9);
    expect(ds.rows).toHaveLength(9);
    expect(ds.rejected).toEqual({});
    const [plain, pendingFirst, lateSecond] = ds.rows;
    expect(plain).toMatchObject({
      callId: 'c_000001', answered: true, outcome: 'booked', revenueUsd: 349, campaignId: 'cmp_01',
      channel: 'paid_search', durationSeconds: 253, agentId: 'agt_06',
    });
    expect(pendingFirst).toMatchObject({ outcome: null, revenueUsd: null });
    expect(lateSecond).toMatchObject({ outcome: 'booked', revenueUsd: 120 });
    // out-of-order call: later update appears first in the file
    expect(ds.rows[5]?.updatedAt).toBe('2026-09-02T10:00:00.000Z');
    expect(ds.rows[6]?.updatedAt).toBe('2026-09-01T15:03:10.000Z');
    // unanswered and pending: no agent, no outcome
    expect(ds.rows[7]).toMatchObject({ answered: false, outcome: null, agentId: null });
    // no-campaign call
    expect(ds.rows[8]).toMatchObject({ campaignId: null, channel: 'referral', revenueUsd: null });
  });

  it('rejects and counts invalid rows by reason', () => {
    const ds = loadDataset(fixtures, 'calls.invalid.csv');
    expect(ds.rows).toHaveLength(1);
    expect(ds.rowsRead).toBe(4);
    expect(ds.rejected).toEqual({ invalid_timestamp: 1, invalid_outcome: 1, invalid_channel: 1 });
  });

  it('rejects a channel that differs from the campaign channel', () => {
    const ds = loadDataset(fixtures, 'calls.mismatch.csv');
    expect(ds.rows).toHaveLength(0);
    expect(ds.rejected).toEqual({ channel_mismatch: 1 });
  });

  it.skipIf(!existsSync(realDir))('loads the real dataset with nothing rejected', () => {
    const ds = loadDataset(realDir);
    expect(ds.rowsRead).toBe(5411);
    expect(ds.rows).toHaveLength(5411);
    expect(ds.rejected).toEqual({});
    expect(ds.campaigns).toHaveLength(12);
    expect(ds.locations).toHaveLength(8);
  });
});

describe('loadDataset reference checks', () => {
  it('rejects unknown campaign and location ids', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ds-'));
    try {
      copyFileSync(join(fixtures, 'campaigns.csv'), join(dir, 'campaigns.csv'));
      copyFileSync(join(fixtures, 'locations.csv'), join(dir, 'locations.csv'));
      const header = readFileSync(join(fixtures, 'calls.mismatch.csv'), 'utf8').split(/\r?\n/)[0];
      const base = 'c_1,2026-09-01T12:08:16Z,2026-09-01T12:12:29Z,253,h_1,+1-555-0100';
      writeFileSync(join(dir, 'calls.csv'), [
        header,
        `${base},cmp_99,paid_search,loc_02,true,missed,,agt_06,2026-09-01T12:12:52Z`,
        `${base},cmp_01,paid_search,loc_99,true,missed,,agt_06,2026-09-01T12:12:52Z`,
      ].join('\n'));
      const ds = loadDataset(dir);
      expect(ds.rows).toHaveLength(0);
      expect(ds.rejected).toEqual({ unknown_campaign: 1, unknown_location: 1 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// A scratch dataset dir seeded with the fixture reference files; `calls` is the full calls.csv text.
function withDataset(calls: string, ref: { campaigns?: string; locations?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ds-'));
  writeFileSync(join(dir, 'campaigns.csv'), ref.campaigns ?? readFileSync(join(fixtures, 'campaigns.csv'), 'utf8'));
  writeFileSync(join(dir, 'locations.csv'), ref.locations ?? readFileSync(join(fixtures, 'locations.csv'), 'utf8'));
  writeFileSync(join(dir, 'calls.csv'), calls);
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

const CALLS_HEADER = 'call_id,started_at,ended_at,duration_seconds,caller_number_hash,tracking_number,campaign_id,marketing_channel,location_id,answered,outcome,revenue_usd,agent_id,updated_at';
const callLine = (over: { ended?: string; outcome?: string; revenue?: string } = {}) =>
  `c_1,2026-09-01T12:08:16Z,${over.ended ?? '2026-09-01T12:12:29Z'},253,h_1,+1-555-0100,cmp_01,paid_search,loc_02,true,${over.outcome ?? 'missed'},${over.revenue ?? ''},agt_06,2026-09-01T12:12:52Z`;

describe('loadDataset input hygiene', () => {
  it('parses BOM-prefixed files the same as plain ones (a BOM must not corrupt the first column name)', () => {
    const plain = loadDataset(fixtures, 'calls.basic.csv');
    const read = (f: string) => readFileSync(join(fixtures, f), 'utf8');
    const t = withDataset('\uFEFF' + read('calls.basic.csv'), {
      campaigns: '\uFEFF' + read('campaigns.csv'), locations: '\uFEFF' + read('locations.csv'),
    });
    try {
      expect(loadDataset(t.dir)).toEqual(plain);
    } finally { t.done(); }
  });

  it('rejects revenue on a row whose outcome is not booked', () => {
    const t = withDataset([CALLS_HEADER, callLine({ outcome: 'missed', revenue: '50.00' }), callLine({ outcome: '', revenue: '10' })].join('\n'));
    try {
      const ds = loadDataset(t.dir);
      expect(ds.rows).toHaveLength(0);
      expect(ds.rejected).toEqual({ revenue_without_booking: 2 });
    } finally { t.done(); }
  });

  it('rejects a call that ends before it starts, and keeps one that ends at the same instant', () => {
    const t = withDataset([
      CALLS_HEADER,
      callLine({ ended: '2026-09-01T12:00:00Z' }),
      callLine({ ended: '2026-09-01T12:08:16Z' }),
    ].join('\n'));
    try {
      const ds = loadDataset(t.dir);
      expect(ds.rows).toHaveLength(1);
      expect(ds.rejected).toEqual({ ended_before_started: 1 });
    } finally { t.done(); }
  });

  it('names the file, line and field of a malformed campaigns.csv row', () => {
    const t = withDataset(CALLS_HEADER, {
      campaigns: 'campaign_id,name,channel,daily_budget_usd\ncmp_01,Brand,paid_search,150\ncmp_02,Social,social,n/a\n',
    });
    try {
      expect(() => loadDataset(t.dir)).toThrow(/campaigns\.csv line 3.*daily_budget_usd/);
    } finally { t.done(); }
  });

  it('names the file, line and field of a malformed locations.csv row', () => {
    const t = withDataset(CALLS_HEADER, {
      locations: 'location_id,name,timezone\nloc_01,North,America/New_York\nloc_02,,America/New_York\n',
    });
    try {
      expect(() => loadDataset(t.dir)).toThrow(/locations\.csv line 3.*name/);
    } finally { t.done(); }
  });

  it('loads a header-only calls.csv as an empty dataset', () => {
    const t = withDataset(CALLS_HEADER + '\n');
    try {
      const ds = loadDataset(t.dir);
      expect(ds.rows).toEqual([]);
      expect(ds.rowsRead).toBe(0);
      expect(ds.rejected).toEqual({});
      expect(ds.campaigns.length).toBeGreaterThan(0);
    } finally { t.done(); }
  });
});
