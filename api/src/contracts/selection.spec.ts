import { describe, expect, it } from 'vitest';
import type { CallDto } from './domain.js';
import { matchesSelection, parseSourceKey, sourceKeyOf, type Selection } from './selection.js';

const call = (c: Partial<CallDto> = {}): CallDto => ({
  callId: 'c_000123',
  startedAt: '2026-10-29T15:00:00Z',
  endedAt: '2026-10-29T15:05:00Z',
  durationSeconds: 300,
  callerNumberHash: 'h_abc',
  trackingNumber: '+1-555-0101',
  campaignId: 'cmp_02',
  campaignName: 'Search - Core Services',
  channel: 'paid_search',
  locationId: 'loc_01',
  locationName: 'Northside Office',
  answered: true,
  outcome: 'booked',
  revenueUsd: 100,
  agentId: 'agt_01',
  updatedAt: '2026-10-29T15:06:00Z',
  ...c,
});

const sel = (s: Partial<Selection> = {}): Selection =>
  ({ from: '2026-10-29T00:00:00Z', to: '2026-10-30T00:00:00Z', sources: [], outcomes: [], q: '', ...s });

describe('matchesSelection', () => {
  it('applies the half-open [from,to) range to startedAt', () => {
    expect(matchesSelection(call({ startedAt: '2026-10-29T00:00:00Z' }), sel())).toBe(true);
    expect(matchesSelection(call({ startedAt: '2026-10-30T00:00:00Z' }), sel())).toBe(false);
  });
  it('matches channel, channel/campaign and channel/none source keys', () => {
    expect(matchesSelection(call(), sel({ sources: ['paid_search'] }))).toBe(true);
    expect(matchesSelection(call(), sel({ sources: ['paid_search/cmp_02'] }))).toBe(true);
    expect(matchesSelection(call(), sel({ sources: ['paid_search/cmp_01'] }))).toBe(false);
    expect(matchesSelection(call({ channel: 'organic', campaignId: null, campaignName: null }), sel({ sources: ['organic/none'] }))).toBe(true);
  });
  it('ORs several sources and several outcomes', () => {
    expect(matchesSelection(call(), sel({ sources: ['social', 'paid_search/cmp_02'] }))).toBe(true);
    expect(matchesSelection(call(), sel({ outcomes: ['missed', 'booked'] }))).toBe(true);
  });
  it('outcome filter matches pending and can be ignored for rates', () => {
    expect(matchesSelection(call({ outcome: 'pending' }), sel({ outcomes: ['pending'] }))).toBe(true);
    expect(matchesSelection(call({ outcome: 'missed' }), sel({ outcomes: ['booked'] }))).toBe(false);
    expect(matchesSelection(call({ outcome: 'missed' }), sel({ outcomes: ['booked'] }), { ignoreOutcome: true })).toBe(true);
  });
  it('q matches campaign, channel label, location, tracking number and call id case-insensitively', () => {
    for (const q of ['core serv', 'PAID SEARCH', 'northside', '0101', 'C_000123']) expect(matchesSelection(call(), sel({ q }))).toBe(true);
    expect(matchesSelection(call(), sel({ q: 'zzz' }))).toBe(false);
  });
  it('trims q, treats blank q as match-all and skips a null campaign name', () => {
    expect(matchesSelection(call(), sel({ q: '  northside  ' }))).toBe(true);
    expect(matchesSelection(call(), sel({ q: '   ' }))).toBe(true);
    expect(matchesSelection(call({ campaignName: null }), sel({ q: 'core' }))).toBe(false);
  });
});

describe('parseSourceKey', () => {
  it('rejects unknown channels and malformed keys', () => {
    expect(parseSourceKey('paid_search/cmp_02')).toEqual({ channel: 'paid_search', campaign: 'cmp_02' });
    expect(parseSourceKey('organic/none')).toEqual({ channel: 'organic', campaign: 'none' });
    expect(parseSourceKey('tv')).toBeNull();
    expect(parseSourceKey('paid_search/a/b')).toBeNull();
  });
  it('returns a null campaign for a bare channel and rejects an empty segment', () => {
    expect(parseSourceKey('paid_search')).toEqual({ channel: 'paid_search', campaign: null });
    expect(parseSourceKey('paid_search/')).toBeNull();
  });
});

describe('sourceKeyOf', () => {
  it('builds the full source key', () => {
    expect(sourceKeyOf(call())).toEqual({ channel: 'paid_search', campaign: 'paid_search/cmp_02' });
    expect(sourceKeyOf({ channel: 'organic', campaignId: null })).toEqual({ channel: 'organic', campaign: 'organic/none' });
  });
});
