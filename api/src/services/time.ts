import { DateTime, IANAZone } from 'luxon';

const DAY_MS = 86_400_000;
const PRESET_DAYS = { '7d': 7, '30d': 30, '60d': 60 } as const;

export function isValidZone(tz: string): boolean {
  return tz !== '' && IANAZone.isValidZone(tz);
}

function iso(dt: DateTime): string {
  const out = dt.toUTC().toISO();
  if (out === null) throw new Error('invalid date');
  return out;
}

// design §9.2: presets end at the next local midnight after dataNow's local day and
// start N local days earlier; explicit bounds pass through untouched.
export function resolveRange(
  input: { from?: string; to?: string; preset?: '7d' | '30d' | '60d' },
  dataNow: string,
  tz: string,
): { from: string; to: string } {
  if (input.from !== undefined && input.to !== undefined) {
    return { from: input.from, to: input.to };
  }
  const days = PRESET_DAYS[input.preset ?? '7d'];
  const to = DateTime.fromISO(dataNow, { zone: 'utc' }).setZone(tz).startOf('day').plus({ days: 1 });
  return { from: iso(to.minus({ days })), to: iso(to) };
}

// Assumes `from` sits on a bucket boundary (presets always do). Hours step in absolute
// time so the DST-end day yields 25 buckets; days step in local calendar days.
export function buildBuckets(
  from: string,
  to: string,
  interval: 'hour' | 'day',
  tz: string,
): { start: string; end: string }[] {
  const end = DateTime.fromISO(to, { zone: 'utc' }).setZone(tz);
  const step = interval === 'day' ? { days: 1 } : { hours: 1 };
  const buckets: { start: string; end: string }[] = [];
  let start = DateTime.fromISO(from, { zone: 'utc' }).setZone(tz);
  while (start < end) {
    const next = start.plus(step);
    buckets.push({ start: iso(start), end: iso(next < end ? next : end) });
    start = next;
  }
  return buckets;
}

// Budget accrues only over elapsed data time, so the upper bound is min(to, dataNow).
export function budgetDays(from: string, to: string, dataNow: string): number {
  const f = DateTime.fromISO(from, { zone: 'utc' }).toMillis();
  const upper = Math.min(
    DateTime.fromISO(to, { zone: 'utc' }).toMillis(),
    DateTime.fromISO(dataNow, { zone: 'utc' }).toMillis(),
  );
  return Math.max(0, (upper - f) / DAY_MS);
}
