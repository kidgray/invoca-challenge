import type { Db } from './db.js';
import type { ChangeKind } from '../contracts/domain.js';
import type { CallRow } from '../ingestion/row-schema.js';

export interface SinceEvent { seq: number; change: ChangeKind; callId: string; payload: CallRow }
export interface ActivityEvent { seq: number; change: ChangeKind; at: string; payload: CallRow }

interface EventRecord { seq: number; call_id: string; updated_at: string; change: ChangeKind; payload: string }

/** Append-only event log (design §12.1). The payload is the CallRow as JSON. */
export class EventsRepo {
  private readonly appendStmt;
  private readonly maxStmt;
  private readonly sinceStmt;
  private readonly activityStmt;

  constructor(db: Db) {
    this.appendStmt = db.prepare(
      'INSERT INTO call_events (call_id, updated_at, content_hash, change, payload) VALUES (?, ?, ?, ?, ?)');
    this.maxStmt = db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM call_events');
    this.sinceStmt = db.prepare(
      'SELECT seq, call_id, updated_at, change, payload FROM call_events WHERE seq > ? ORDER BY seq LIMIT ?');
    // A null cursor means "from the newest"; the sentinel is above any real seq.
    this.activityStmt = db.prepare(
      `SELECT seq, call_id, updated_at, change, payload FROM call_events
       WHERE change != 'unchanged' AND seq < COALESCE(?, 9223372036854775807)
       ORDER BY seq DESC LIMIT ?`);
  }

  append(row: CallRow, hash: string, change: ChangeKind): number {
    const result = this.appendStmt.run(row.callId, row.updatedAt, hash, change, JSON.stringify(row));
    return Number(result.lastInsertRowid);
  }

  maxSeq(): number { return (this.maxStmt.get() as { seq: number }).seq; }

  since(seq: number, limit: number): SinceEvent[] {
    return (this.sinceStmt.all(seq, limit) as EventRecord[]).map((r) => (
      { seq: r.seq, change: r.change, callId: r.call_id, payload: JSON.parse(r.payload) as CallRow }));
  }

  activity(beforeSeq: number | null, limit: number): ActivityEvent[] {
    return (this.activityStmt.all(beforeSeq, limit) as EventRecord[]).map((r) => (
      { seq: r.seq, change: r.change, at: r.updated_at, payload: JSON.parse(r.payload) as CallRow }));
  }
}
