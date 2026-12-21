import { formatDateTime, formatPercent, formatRelative, formatUsd } from './format';

describe('format', () => {
  it('formatPercent rounds to whole percent and shows a dash for null', () => {
    expect(formatPercent(null)).toBe('—');
    expect(formatPercent(0.2345)).toBe('23%');
    expect(formatPercent(0)).toBe('0%');
  });

  it('formatUsd has no cents and n/a for null', () => {
    expect(formatUsd(432894)).toBe('$432,894');
    expect(formatUsd(null)).toBe('n/a');
  });

  it('formatDateTime renders 24-hour time in the given zone', () => {
    expect(formatDateTime('2026-10-29T18:03:00Z', 'America/New_York')).toBe('Oct 29, 14:03');
    expect(formatDateTime('2026-10-29T18:03:00Z', 'America/Phoenix')).toBe('Oct 29, 11:03');
  });

  it('formatRelative buckets by age', () => {
    const asOf = '2026-10-29T12:00:00Z';
    expect(formatRelative('2026-10-29T11:59:30Z', asOf)).toBe('just now');
    expect(formatRelative('2026-10-29T11:57:00Z', asOf)).toBe('3 min ago');
    expect(formatRelative('2026-10-29T09:00:00Z', asOf)).toBe('3 h ago');
    expect(formatRelative('2026-10-28T11:00:00Z', asOf)).toBe('1 day ago');
    expect(formatRelative('2026-10-27T11:00:00Z', asOf)).toBe('2 days ago');
  });
});
