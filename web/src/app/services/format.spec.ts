import { OUTCOME_FILTER_VALUES } from '@contracts/domain.js';
import { formatBucketFull, formatBucketLabel, formatDateTime, formatDuration, formatPercent, formatRelative, formatUsd, OUTCOME_LABELS } from './format';

describe('format', () => {
  it('formatPercent rounds to whole percent and shows a dash for null', () => {
    expect(formatPercent(null)).toBe('—');
    expect(formatPercent(0.2345)).toBe('23%');
    expect(formatPercent(0)).toBe('0%');
  });

  it('formatUsd has no cents and a dash for null, like formatPercent', () => {
    expect(formatUsd(432894)).toBe('$432,894');
    expect(formatUsd(null)).toBe('—');
    expect(formatUsd(null)).toBe(formatPercent(null));
  });

  it('formatDateTime renders 24-hour time in the given zone', () => {
    expect(formatDateTime('2026-10-29T18:03:00Z', 'America/New_York')).toBe('Oct 29, 14:03');
    expect(formatDateTime('2026-10-29T18:03:00Z', 'America/Phoenix')).toBe('Oct 29, 11:03');
  });

  it('formatBucketLabel is a clock time per hour and a weekday date per day, in the given zone', () => {
    expect(formatBucketLabel('2026-10-29T18:00:00Z', 'America/New_York', 'hour')).toBe('14:00');
    expect(formatBucketLabel('2026-10-29T04:00:00Z', 'America/New_York', 'day')).toBe('Thu Oct 29');
    expect(formatBucketLabel('2026-10-29T04:00:00Z', 'UTC', 'day')).toBe('Thu Oct 29');
    expect(formatBucketLabel('2026-10-29T00:00:00Z', 'America/Phoenix', 'day')).toBe('Wed Oct 28');
  });

  it('formatBucketFull carries the local date and time', () => {
    expect(formatBucketFull('2026-10-29T18:00:00Z', 'America/New_York')).toBe('Thu Oct 29, 14:00');
  });

  it('formatDuration shows minutes and zero-padded seconds', () => {
    expect(formatDuration(45)).toBe('45s');
    expect(formatDuration(300)).toBe('5m 00s');
    expect(formatDuration(253)).toBe('4m 13s');
  });

  it('formatRelative buckets by age', () => {
    const asOf = '2026-10-29T12:00:00Z';
    expect(formatRelative('2026-10-29T11:59:30Z', asOf)).toBe('just now');
    expect(formatRelative('2026-10-29T11:57:00Z', asOf)).toBe('3 min ago');
    expect(formatRelative('2026-10-29T09:00:00Z', asOf)).toBe('3 h ago');
    expect(formatRelative('2026-10-28T11:00:00Z', asOf)).toBe('1 day ago');
    expect(formatRelative('2026-10-27T11:00:00Z', asOf)).toBe('2 days ago');
  });

  it('OUTCOME_LABELS names every outcome and pending with a distinct, non-empty label', () => {
    expect(Object.keys(OUTCOME_LABELS).sort()).toEqual([...OUTCOME_FILTER_VALUES].sort());
    const labels = OUTCOME_FILTER_VALUES.map((o) => OUTCOME_LABELS[o]);
    expect(labels.every((l) => l.trim() !== '')).toBe(true);
    expect(new Set(labels).size).toBe(labels.length);
    expect(OUTCOME_LABELS.pending).toBe('Pending');
  });
});
