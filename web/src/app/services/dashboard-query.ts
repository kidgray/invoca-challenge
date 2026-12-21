import type { ParamMap, Params } from '@angular/router';
import { DateTime } from 'luxon';
import { OUTCOME_FILTER_VALUES, type OutcomeOrPending } from '@contracts/domain.js';
import { parseSourceKey, type SourceKey } from '@contracts/selection.js';

export type Preset = '7d' | '30d' | '60d';
export interface DashboardQuery {
  preset: Preset;
  from: string | null; // 'YYYY-MM-DD' local dates, inclusive
  to: string | null;
  sources: SourceKey[];
  outcomes: OutcomeOrPending[];
  q: string;
  tz: string;
}

const PRESETS: readonly Preset[] = ['7d', '30d', '60d'];
const DEFAULT_PRESET: Preset = '7d';
const MAX_Q_LENGTH = 100;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidTimeZone(tz: string): boolean {
  if (tz === '') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function isRealDate(s: string): boolean {
  return DATE_RE.test(s) && DateTime.fromISO(s, { zone: 'utc' }).isValid;
}

// Invalid values are dropped, never thrown (design §2.1: the URL is the source of truth, so a hand-edited one falls back to defaults).
export function parseDashboardQuery(params: ParamMap, browserTz: string): DashboardQuery {
  let from: string | null = params.get('from');
  let to: string | null = params.get('to');
  if (!(from && to && isRealDate(from) && isRealDate(to) && from <= to)) {
    from = null;
    to = null;
  }

  const presetParam = params.get('preset') as Preset | null;
  const preset = presetParam && PRESETS.includes(presetParam) ? presetParam : DEFAULT_PRESET;

  const q = (params.get('q') ?? '').trim();
  const tz = params.get('tz');

  return {
    preset,
    from,
    to,
    sources: params.getAll('source').filter((s) => parseSourceKey(s) !== null),
    outcomes: params.getAll('outcome').filter((o): o is OutcomeOrPending => (OUTCOME_FILTER_VALUES as readonly string[]).includes(o)),
    q: q.length <= MAX_Q_LENGTH ? q : '',
    tz: tz !== null && isValidTimeZone(tz) ? tz : browserTz,
  };
}

function hasCustomRange(q: DashboardQuery): boolean {
  return q.from !== null && q.to !== null;
}

export function toQueryParams(q: DashboardQuery, browserTz: string): Params {
  const params: Params = {};
  if (hasCustomRange(q)) {
    params['from'] = q.from;
    params['to'] = q.to;
  } else if (q.preset !== DEFAULT_PRESET) {
    params['preset'] = q.preset;
  }
  if (q.sources.length > 0) params['source'] = q.sources;
  if (q.outcomes.length > 0) params['outcome'] = q.outcomes;
  if (q.q !== '') params['q'] = q.q;
  if (q.tz !== browserTz) params['tz'] = q.tz;
  return params;
}

export function toApiParams(q: DashboardQuery): Record<string, string | string[]> {
  const params: Record<string, string | string[]> = { tz: q.tz };
  if (q.from !== null && q.to !== null) {
    // Inclusive local dates become a half-open [from, to) instant range in the selected zone.
    params['from'] = DateTime.fromISO(q.from, { zone: q.tz }).startOf('day').toUTC().toISO()!;
    params['to'] = DateTime.fromISO(q.to, { zone: q.tz }).plus({ days: 1 }).startOf('day').toUTC().toISO()!;
  } else {
    params['preset'] = q.preset;
  }
  if (q.sources.length > 0) params['source'] = q.sources;
  if (q.outcomes.length > 0) params['outcome'] = q.outcomes;
  if (q.q !== '') params['q'] = q.q;
  return params;
}

export function activeFilterCount(q: DashboardQuery, browserTz: string): number {
  return [
    q.sources.length > 0,
    q.outcomes.length > 0,
    q.q !== '',
    hasCustomRange(q) || q.preset !== DEFAULT_PRESET,
    q.tz !== browserTz,
  ].filter(Boolean).length;
}
