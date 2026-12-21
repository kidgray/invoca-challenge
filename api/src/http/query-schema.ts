import { z } from 'zod';
import { OUTCOME_FILTER_VALUES, type OutcomeOrPending } from '../contracts/domain.js';
import { parseSourceKey, type Selection } from '../contracts/selection.js';
import { isValidZone, resolveRange } from '../services/time.js';
import type { InvalidParam } from './problem.js';

export type SelectionResult =
  | { ok: true; sel: Selection; tz: string }
  | { ok: false; invalidParams: InvalidParam[] };

// Express yields a string for one occurrence and an array for repeats. A comma-joined
// value stays a single string and fails the per-item checks below.
const many = z.preprocess((v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]), z.array(z.string()));
const instant = z.iso.datetime({ offset: true });

const schema = z.object({
  from: instant.optional(),
  to: instant.optional(),
  preset: z.enum(['7d', '30d', '60d']).default('7d'),
  tz: z.string().default('UTC').refine(isValidZone, 'unknown IANA timezone'),
  source: many.pipe(z.array(z.string().refine((s) => parseSourceKey(s) !== null, 'not a channel or channel/campaign key'))),
  outcome: many.pipe(z.array(z.string().refine((o) => (OUTCOME_FILTER_VALUES as readonly string[]).includes(o), 'not a known outcome'))),
  q: z.string().max(100, 'at most 100 characters').default(''),
});

const MAX_RANGE_MS = 366 * 86_400_000;
const ms = (s: string): number => new Date(s).getTime();

// Validates before resolveRange/buildBuckets, which assume well-formed input.
export function parseSelectionQuery(query: unknown, ctx: { dataNow: string }): SelectionResult {
  const parsed = schema.safeParse(query ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      invalidParams: parsed.error.issues.map((i) => ({ name: String(i.path[0] ?? 'query'), reason: i.message })),
    };
  }
  const v = parsed.data;
  if ((v.from === undefined) !== (v.to === undefined)) {
    return { ok: false, invalidParams: [{ name: v.from === undefined ? 'from' : 'to', reason: 'from and to must be given together' }] };
  }
  const explicit = v.from !== undefined && v.to !== undefined;
  if (explicit && !(ms(v.from!) < ms(v.to!))) {
    return { ok: false, invalidParams: [{ name: 'from', reason: 'from must be before to' }] };
  }
  // Bounds the bucket count volume() can allocate from a hand-edited URL.
  if (explicit && ms(v.to!) - ms(v.from!) > MAX_RANGE_MS) {
    return { ok: false, invalidParams: [{ name: 'to', reason: 'range must not exceed 366 days' }] };
  }
  const range = explicit
    ? resolveRange({ from: new Date(v.from!).toISOString(), to: new Date(v.to!).toISOString() }, ctx.dataNow, v.tz)
    : resolveRange({ preset: v.preset }, ctx.dataNow, v.tz);
  return {
    ok: true, tz: v.tz,
    sel: { from: range.from, to: range.to, sources: v.source, outcomes: v.outcome as OutcomeOrPending[], q: v.q },
  };
}
