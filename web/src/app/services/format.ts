import { DateTime } from 'luxon';
import type { OutcomeOrPending } from '@contracts/domain.js';

export function formatPercent(v: number | null): string {
  return v === null ? '—' : `${Math.round(v * 100)}%`;
}

export function formatCount(v: number): string {
  return v.toLocaleString('en-US');
}

// A dash for "no value", the same as formatPercent, so empty KPI tiles and table cells read alike.
export function formatUsd(v: number | null): string {
  return v === null ? '—' : `$${Math.round(v).toLocaleString('en-US')}`;
}

// 24-hour clock, en-US month abbreviation: 'Oct 29, 14:03'.
export function formatDateTime(iso: string, tz: string): string {
  return DateTime.fromISO(iso, { zone: 'utc' }).setZone(tz).setLocale('en-US').toFormat('LLL d, HH:mm');
}

// Axis labels for the volume chart: 'HH:mm' per hour bucket, 'Thu Oct 29' per day bucket.
export function formatBucketLabel(iso: string, tz: string, interval: 'hour' | 'day'): string {
  const local = DateTime.fromISO(iso, { zone: 'utc' }).setZone(tz).setLocale('en-US');
  return local.toFormat(interval === 'hour' ? 'HH:mm' : 'ccc LLL d');
}

// Tooltip and table-row label for an hour bucket, where the axis tick (HH:mm) has no date: 'Thu Oct 29, 14:00'.
export function formatBucketFull(iso: string, tz: string): string {
  return DateTime.fromISO(iso, { zone: 'utc' }).setZone(tz).setLocale('en-US').toFormat('ccc LLL d, HH:mm');
}

export function formatRelative(iso: string, asOf: string): string {
  const seconds = Math.max(0, (Date.parse(asOf) - Date.parse(iso)) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

// One label per outcome, shared by the filters, table, chart and feed.
export const OUTCOME_LABELS: Record<OutcomeOrPending, string> = {
  booked: 'Booked',
  qualified_lead: 'Qualified lead',
  not_qualified: 'Not qualified',
  missed: 'Missed',
  voicemail: 'Voicemail',
  pending: 'Pending',
};

/** A call's length as "4m 13s", or "45s" under a minute. */
export function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m === 0 ? `${s}s` : `${m}m ${String(s).padStart(2, '0')}s`;
}
