import type { ActivityEntryDto, ActivityPageDto } from '../contracts/api.js';
import type { CallDto, ChangeKind } from '../contracts/domain.js';
import { matchesSelection, type Selection } from '../contracts/selection.js';
import type { CallRow } from '../ingestion/row-schema.js';
import type { ActivityEvent } from '../repositories/events-repo.js';

export interface ActivitySource {
  activity(before: number | null, limit: number): ActivityEvent[];
  currentCall(callId: string): CallRow | undefined;
  toDto(row: CallRow): CallDto;
}

const KIND: Record<Exclude<ChangeKind, 'unchanged'>, ActivityEntryDto['kind']> = {
  created: 'new_call', outcome_resolved: 'outcome_arrived', updated: 'call_updated',
};

/**
 * design §7.3: entries show the state at event time, but the filter asks about the call's
 * current state, so a call that later resolved to booked keeps its earlier pending entry.
 * Reads the log newest-first in batches until `limit` entries match or the log runs out.
 */
export function collectActivity(
  src: ActivitySource, sel: Selection, before: number | null, limit: number, batchSize: number,
): Pick<ActivityPageDto, 'entries' | 'nextCursor'> {
  const entries: ActivityEntryDto[] = [];
  let cursor = before;
  let more = false; // whether older events remain unread after the last returned entry
  while (entries.length < limit) {
    const page = src.activity(cursor, batchSize);
    for (const [i, ev] of page.entries()) {
      cursor = ev.seq;
      const kind = ev.change === 'unchanged' ? undefined : KIND[ev.change];
      const current = src.currentCall(ev.payload.callId);
      if (!kind || !current || !matchesSelection(src.toDto(current), sel)) continue;
      entries.push({ seq: ev.seq, kind, at: ev.at, call: src.toDto(ev.payload) });
      if (entries.length === limit) { more = i < page.length - 1 || page.length === batchSize; break; }
    }
    if (page.length < batchSize) break;
  }
  // A full page may be the last one; the client then gets an empty page, which is harmless.
  return { entries, nextCursor: more ? (entries[entries.length - 1]?.seq ?? null) : null };
}
