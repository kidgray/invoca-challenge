import type { CallDto, ChangeKind } from '../contracts/domain.js';
import type { Db } from '../repositories/db.js';
import type { CallsRepo } from '../repositories/calls-repo.js';
import type { EventsRepo } from '../repositories/events-repo.js';
import { contentHash } from './content-hash.js';
import type { CallRow } from './row-schema.js';

export interface IngestResult { seq: number; change: ChangeKind; call: CallDto | null }

/**
 * Order-safe, idempotent ingestion (design §4.2). Each row is logged as exactly
 * one event and applied to `calls` in a single transaction.
 */
export function createIngestor(db: Db, repos: { calls: CallsRepo; events: EventsRepo }) {
  const { calls, events } = repos;

  const apply = (row: CallRow): IngestResult => {
    const hash = contentHash(row);
    const stored = calls.get(row.callId);

    if (!stored) {
      const seq = events.append(row, hash, 'created');
      calls.insert(row, hash, seq);
      return { seq, change: 'created', call: calls.toDto(row) };
    }

    if (row.updatedAt <= stored.updatedAt) {
      return { seq: events.append(row, hash, 'unchanged'), change: 'unchanged', call: null };
    }

    if (hash === stored.contentHash) {
      // Same content, later timestamp: advance updated_at only, leave last_seq.
      const seq = events.append(row, hash, 'unchanged');
      calls.update(row, hash, null);
      return { seq, change: 'unchanged', call: null };
    }

    const change: ChangeKind = stored.outcome === null && row.outcome !== null ? 'outcome_resolved' : 'updated';
    const seq = events.append(row, hash, change);
    calls.update(row, hash, seq);
    return { seq, change, call: calls.toDto(row) };
  };

  const tx = db.transaction(apply);
  return { ingest: (row: CallRow): IngestResult => tx(row) };
}
