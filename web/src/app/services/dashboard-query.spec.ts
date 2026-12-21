import { convertToParamMap } from '@angular/router';
import { activeFilterCount, DashboardQuery, parseDashboardQuery, toApiParams, toQueryParams } from './dashboard-query';

const TZ = 'America/New_York';
const base: DashboardQuery = { preset: '7d', from: null, to: null, sources: [], outcomes: [], q: '', tz: TZ };
const parse = (p: Record<string, string | string[]>) => parseDashboardQuery(convertToParamMap(p), TZ);

describe('parseDashboardQuery', () => {
  it('drops garbage values and falls back to defaults (design §2.1)', () => {
    expect(parse({ from: 'banana', tz: 'Mars/Base', source: 'tv', outcome: 'won' })).toEqual(base);
  });

  it('drops a range whose from is after to, and an empty tz', () => {
    const q = parse({ from: '2026-10-29', to: '2026-10-01', tz: '' });
    expect(q.from).toBeNull();
    expect(q.to).toBeNull();
    expect(q.tz).toBe(TZ);
  });

  it('rejects impossible dates and an unknown preset', () => {
    expect(parse({ from: '2026-02-30', to: '2026-03-02', preset: '90d' })).toEqual(base);
  });

  it('keeps valid values', () => {
    const q = parse({ preset: '30d', source: ['paid_search', 'social/cmp_02', 'x'], outcome: ['booked', 'pending', 'nope'], q: '  abc ', tz: 'UTC' });
    expect(q).toEqual({ ...base, preset: '30d', sources: ['paid_search', 'social/cmp_02'], outcomes: ['booked', 'pending'], q: 'abc', tz: 'UTC' });
  });

  it('drops an over-long q', () => {
    expect(parse({ q: 'a'.repeat(101) }).q).toBe('');
  });
});

describe('toQueryParams', () => {
  it('omits defaults', () => {
    expect(toQueryParams(base, TZ)).toEqual({});
  });

  it('uses from/to instead of preset for a custom range', () => {
    expect(toQueryParams({ ...base, preset: '30d', from: '2026-10-01', to: '2026-10-05' }, TZ)).toEqual({ from: '2026-10-01', to: '2026-10-05' });
  });

  it('round-trips through parseDashboardQuery', () => {
    const q: DashboardQuery = { preset: '7d', from: '2026-10-01', to: '2026-10-05', sources: ['paid_search', 'social/cmp_02'], outcomes: ['missed', 'pending'], q: 'abc', tz: 'Europe/London' };
    expect(parse(toQueryParams(q, TZ) as Record<string, string | string[]>)).toEqual(q);
    const p: DashboardQuery = { ...base, preset: '60d' };
    expect(parse(toQueryParams(p, TZ) as Record<string, string | string[]>)).toEqual(p);
  });
});

describe('toApiParams', () => {
  it('converts a custom range to instants in the selected zone', () => {
    expect(toApiParams({ ...base, from: '2026-10-23', to: '2026-10-29' })).toEqual({
      tz: TZ, from: '2026-10-23T04:00:00.000Z', to: '2026-10-30T04:00:00.000Z',
    });
  });

  // The inclusive end date becomes the next local midnight, so a range containing the fall-back day (2026-11-01)
  // is 49 hours long in New York and the end offset differs from the start offset (design §4.3).
  it('converts a custom range across the end of daylight saving time in America/New_York', () => {
    expect(toApiParams({ ...base, from: '2026-10-31', to: '2026-11-01' })).toEqual({
      tz: TZ, from: '2026-10-31T04:00:00.000Z', to: '2026-11-02T05:00:00.000Z',
    });
  });

  it('uses a fixed -07:00 offset for America/Phoenix on both sides of 2026-11-01', () => {
    expect(toApiParams({ ...base, tz: 'America/Phoenix', from: '2026-10-31', to: '2026-11-01' })).toEqual({
      tz: 'America/Phoenix', from: '2026-10-31T07:00:00.000Z', to: '2026-11-02T07:00:00.000Z',
    });
  });

  it('sends preset and only non-empty lists', () => {
    expect(toApiParams(base)).toEqual({ tz: TZ, preset: '7d' });
    expect(toApiParams({ ...base, sources: ['social'], outcomes: ['booked'], q: 'x' })).toEqual({
      tz: TZ, preset: '7d', source: ['social'], outcome: ['booked'], q: 'x',
    });
  });
});

describe('activeFilterCount', () => {
  it('is 0 for defaults', () => {
    expect(activeFilterCount(base, TZ)).toBe(0);
  });

  it('counts each active dimension once', () => {
    expect(activeFilterCount({ ...base, sources: ['a', 'b'] as string[], outcomes: ['booked'], q: 'x', preset: '30d', tz: 'UTC' }, TZ)).toBe(5);
    expect(activeFilterCount({ ...base, from: '2026-10-01', to: '2026-10-02' }, TZ)).toBe(1);
  });
});
