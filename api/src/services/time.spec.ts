import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { budgetDays, buildBuckets, isValidZone, resolveRange } from './time.js';

const DATA_NOW = '2026-10-30T02:22:51Z';

describe('time ranges and buckets', () => {
  it('7d in America/New_York ends with Oct 29 local', () => {
    expect(resolveRange({ preset: '7d' }, DATA_NOW, 'America/New_York')).toEqual({
      from: '2026-10-23T04:00:00.000Z',
      to: '2026-10-30T04:00:00.000Z',
    });
  });
  it('7d in UTC ends with Oct 30 (partial)', () => {
    expect(resolveRange({ preset: '7d' }, DATA_NOW, 'UTC')).toEqual({
      from: '2026-10-24T00:00:00.000Z',
      to: '2026-10-31T00:00:00.000Z',
    });
  });
  it('Phoenix uses UTC-7 with no DST', () => {
    expect(resolveRange({ preset: '7d' }, DATA_NOW, 'America/Phoenix').to).toBe('2026-10-30T07:00:00.000Z');
  });
  it('Europe/London works (outside the office zones; UK DST ended Oct 25, 2026, so GMT)', () => {
    expect(resolveRange({ preset: '7d' }, DATA_NOW, 'Europe/London').to).toBe('2026-10-31T00:00:00.000Z');
  });
  it('explicit from/to are returned unchanged', () => {
    expect(resolveRange({ from: '2026-10-01T00:00:00Z', to: '2026-10-02T00:00:00Z' }, DATA_NOW, 'UTC')).toEqual({
      from: '2026-10-01T00:00:00Z',
      to: '2026-10-02T00:00:00Z',
    });
  });
  it('no preset and no explicit range defaults to 7d', () => {
    expect(resolveRange({}, DATA_NOW, 'UTC')).toEqual(resolveRange({ preset: '7d' }, DATA_NOW, 'UTC'));
  });
  it('the DST-end day has 25 hourly buckets in America/New_York', () => {
    expect(buildBuckets('2026-11-01T04:00:00Z', '2026-11-02T05:00:00Z', 'hour', 'America/New_York')).toHaveLength(25);
  });
  it('daily buckets follow local midnights', () => {
    const b = buildBuckets('2026-10-23T04:00:00.000Z', '2026-10-30T04:00:00.000Z', 'day', 'America/New_York');
    expect(b).toHaveLength(7);
    expect(b[6]).toEqual({ start: '2026-10-29T04:00:00.000Z', end: '2026-10-30T04:00:00.000Z' });
  });
  it('budgetDays stops at dataNow', () => {
    expect(budgetDays('2026-10-29T02:22:51Z', '2026-11-01T00:00:00Z', DATA_NOW)).toBeCloseTo(1, 6);
  });
  it('budgetDays is floored at 0', () => {
    expect(budgetDays('2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z', DATA_NOW)).toBe(0);
  });
  it('isValidZone rejects unknown zones', () => {
    expect(isValidZone('Mars/Base')).toBe(false);
    expect(isValidZone('')).toBe(false);
    expect(isValidZone('America/Phoenix')).toBe(true);
  });

  describe('DST end, America/New_York, 2026-11-01', () => {
    const tz = 'America/New_York';
    it('the daily bucket for Nov 1 is 25 hours and ends at local midnight, 2026-11-02T05:00:00Z', () => {
      const [day] = buildBuckets('2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z', 'day', tz);
      expect(day).toEqual({ start: '2026-11-01T04:00:00.000Z', end: '2026-11-02T05:00:00.000Z' });
    });
    it('the hourly view shows the repeated 01:00 as two distinct buckets', () => {
      const b = buildBuckets('2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z', 'hour', tz);
      const repeated = b.filter((x) => DateTime.fromISO(x.start, { zone: tz }).toFormat('HH:mm') === '01:00');
      expect(repeated.map((x) => x.start)).toEqual(['2026-11-01T05:00:00.000Z', '2026-11-01T06:00:00.000Z']);
      expect(new Set(b.map((x) => x.start)).size).toBe(25);
      expect(b[24]!.end).toBe('2026-11-02T05:00:00.000Z');
    });
  });
  it('clamps the last bucket to the range end', () => {
    const days = buildBuckets('2026-10-29T04:00:00.000Z', '2026-10-30T12:00:00.000Z', 'day', 'America/New_York');
    expect(days).toEqual([
      { start: '2026-10-29T04:00:00.000Z', end: '2026-10-30T04:00:00.000Z' },
      { start: '2026-10-30T04:00:00.000Z', end: '2026-10-30T12:00:00.000Z' },
    ]);
    const hours = buildBuckets('2026-10-29T04:00:00.000Z', '2026-10-29T05:30:00.000Z', 'hour', 'America/New_York');
    expect(hours[1]).toEqual({ start: '2026-10-29T05:00:00.000Z', end: '2026-10-29T05:30:00.000Z' });
  });
});
