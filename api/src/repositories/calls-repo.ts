import type { Db } from './db.js';
import type { CallDto } from '../contracts/domain.js';
import type { CallRow } from '../ingestion/row-schema.js';

export type StoredCall = CallRow & { contentHash: string; lastSeq: number | null };

interface CallRecord {
  call_id: string; started_at: string; ended_at: string; duration_seconds: number;
  caller_number_hash: string; tracking_number: string; campaign_id: string | null;
  marketing_channel: CallRow['channel']; location_id: string; answered: number;
  outcome: CallRow['outcome']; revenue_usd: number | null; agent_id: string | null;
  updated_at: string; content_hash: string; last_seq: number | null;
}

interface DtoRecord extends CallRecord { campaign_name: string | null; location_name: string }

const COLUMNS = `call_id, started_at, ended_at, duration_seconds, caller_number_hash, tracking_number,
  campaign_id, marketing_channel, location_id, answered, outcome, revenue_usd, agent_id, updated_at`;

const toRow = (r: CallRecord): CallRow => ({
  callId: r.call_id, startedAt: r.started_at, endedAt: r.ended_at, durationSeconds: r.duration_seconds,
  callerNumberHash: r.caller_number_hash, trackingNumber: r.tracking_number, campaignId: r.campaign_id,
  channel: r.marketing_channel, locationId: r.location_id, answered: r.answered === 1,
  outcome: r.outcome, revenueUsd: r.revenue_usd, agentId: r.agent_id, updatedAt: r.updated_at,
});

const rowParams = (r: CallRow): unknown[] => [
  r.callId, r.startedAt, r.endedAt, r.durationSeconds, r.callerNumberHash, r.trackingNumber,
  r.campaignId, r.channel, r.locationId, r.answered ? 1 : 0, r.outcome, r.revenueUsd, r.agentId, r.updatedAt,
];

export class CallsRepo {
  private readonly getStmt;
  private readonly insertStmt;
  private readonly updateStmt;
  private readonly updateKeepSeqStmt;
  private readonly listStmt;
  private readonly countStmt;
  private readonly campaignNameStmt;
  private readonly locationNameStmt;

  constructor(db: Db) {
    this.getStmt = db.prepare(`SELECT ${COLUMNS}, content_hash, last_seq FROM calls WHERE call_id = ?`);
    this.insertStmt = db.prepare(
      `INSERT INTO calls (${COLUMNS}, content_hash, last_seq) VALUES (${'?, '.repeat(15)}?)`);
    const assignments = `started_at = ?, ended_at = ?, duration_seconds = ?, caller_number_hash = ?,
      tracking_number = ?, campaign_id = ?, marketing_channel = ?, location_id = ?, answered = ?,
      outcome = ?, revenue_usd = ?, agent_id = ?, updated_at = ?, content_hash = ?`;
    this.updateStmt = db.prepare(`UPDATE calls SET ${assignments}, last_seq = ? WHERE call_id = ?`);
    this.updateKeepSeqStmt = db.prepare(`UPDATE calls SET ${assignments} WHERE call_id = ?`);
    this.listStmt = db.prepare(
      `SELECT c.*, p.name AS campaign_name, l.name AS location_name
       FROM calls c
       LEFT JOIN campaigns p ON p.campaign_id = c.campaign_id
       JOIN locations l ON l.location_id = c.location_id
       WHERE c.started_at >= ? AND c.started_at < ?
       ORDER BY c.started_at, c.call_id`);
    this.countStmt = db.prepare('SELECT COUNT(*) AS n FROM calls');
    this.campaignNameStmt = db.prepare('SELECT name FROM campaigns WHERE campaign_id = ?');
    this.locationNameStmt = db.prepare('SELECT name FROM locations WHERE location_id = ?');
  }

  get(callId: string): StoredCall | undefined {
    const r = this.getStmt.get(callId) as CallRecord | undefined;
    return r && { ...toRow(r), contentHash: r.content_hash, lastSeq: r.last_seq };
  }

  insert(row: CallRow, hash: string, seq: number): void {
    this.insertStmt.run(...rowParams(row), hash, seq);
  }

  /** A null seq leaves last_seq unchanged (an update that produced no event). */
  update(row: CallRow, hash: string, seq: number | null): void {
    const [id, ...rest] = rowParams(row);
    if (seq === null) this.updateKeepSeqStmt.run(...rest, hash, id);
    else this.updateStmt.run(...rest, hash, seq, id);
  }

  /** Half-open range [from, to) on started_at. */
  listStartedBetween(from: string, to: string): CallDto[] {
    return (this.listStmt.all(from, to) as DtoRecord[]).map((r) => ({
      ...toRow(r),
      campaignName: r.campaign_name,
      locationName: r.location_name,
      outcome: r.outcome ?? 'pending',
    }));
  }

  toDto(row: CallRow): CallDto {
    const campaign = row.campaignId === null ? undefined
      : (this.campaignNameStmt.get(row.campaignId) as { name: string } | undefined);
    const location = this.locationNameStmt.get(row.locationId) as { name: string } | undefined;
    return {
      ...row,
      campaignName: campaign?.name ?? null,
      locationName: location?.name ?? row.locationId,
      outcome: row.outcome ?? 'pending',
    };
  }

  count(): number { return (this.countStmt.get() as { n: number }).n; }
}
