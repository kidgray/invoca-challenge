import type { CallRow } from '../ingestion/csv.js';

/** Port for where call rows come from (design §3.3); the CSV replay is one adapter. */
export interface CallEventSource { rowsSorted(): CallRow[]; lastCallStartedAt(): string | null }

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function createCsvReplaySource(rows: CallRow[]): CallEventSource {
  // Stable order by updatedAt then callId so replay never depends on file order (design §4.2).
  const sorted = [...rows].sort((a, b) => cmp(a.updatedAt, b.updatedAt) || cmp(a.callId, b.callId));
  let last: string | null = null;
  for (const r of rows) if (last === null || r.startedAt > last) last = r.startedAt;
  return { rowsSorted: () => sorted, lastCallStartedAt: () => last };
}
