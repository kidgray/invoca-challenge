import { createHash } from 'node:crypto';
import type { CallRow } from './row-schema.js';

/**
 * SHA-1 over every field except updatedAt, in a fixed key order (design §4.2).
 * A re-sent event therefore hashes the same however its timestamp differs.
 */
export function contentHash(row: CallRow): string {
  const fields = [
    row.callId, row.startedAt, row.endedAt, row.durationSeconds, row.callerNumberHash,
    row.trackingNumber, row.campaignId, row.channel, row.locationId, row.answered,
    row.outcome, row.revenueUsd, row.agentId,
  ];
  return createHash('sha1').update(JSON.stringify(fields)).digest('hex');
}
