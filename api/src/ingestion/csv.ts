import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import {
  callRowSchema, campaignSchema, locationSchema, rejectionReason,
  type CallRow, type Campaign, type Location,
} from './row-schema.js';

export type { CallRow, Campaign, Location };

export interface Dataset {
  campaigns: Campaign[]; locations: Location[]; rows: CallRow[];
  rowsRead: number; rejected: Record<string, number>;
}

type Record_ = Record<string, string>;

function readCsv(path: string): Record_[] {
  return parse(readFileSync(path, 'utf8'), { columns: true, skip_empty_lines: true }) as Record_[];
}

// CSV header -> schema field name.
function camel(record: Record_): Record_ {
  const out: Record_ = {};
  for (const [k, v] of Object.entries(record)) {
    out[k === 'marketing_channel' ? 'channel' : k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())] = v;
  }
  return out;
}

function parseReference<T>(path: string, schema: { parse(v: unknown): T }): T[] {
  return readCsv(path).map((r) => schema.parse(camel(r)));
}

/**
 * Loads the CSVs. Rows are returned in file order, one per update row; dedup and
 * ordering happen in the replay (design §4.1). Invalid rows are counted by reason,
 * never silently dropped. `callsFile` lets tests point at a fixture.
 */
export function loadDataset(dir: string, callsFile = 'calls.csv'): Dataset {
  const campaigns = parseReference(join(dir, 'campaigns.csv'), campaignSchema);
  const locations = parseReference(join(dir, 'locations.csv'), locationSchema);
  const campaignChannel = new Map(campaigns.map((c) => [c.campaignId, c.channel]));
  const locationIds = new Set(locations.map((l) => l.locationId));

  const raw = readCsv(join(dir, callsFile));
  const rows: CallRow[] = [];
  const rejected: Record<string, number> = {};
  const reject = (reason: string): void => { rejected[reason] = (rejected[reason] ?? 0) + 1; };

  for (const record of raw) {
    const result = callRowSchema.safeParse(camel(record));
    if (!result.success) { reject(rejectionReason(result.error)); continue; }
    const row = result.data;
    if (row.campaignId !== null) {
      const expected = campaignChannel.get(row.campaignId);
      if (expected === undefined) { reject('unknown_campaign'); continue; }
      if (expected !== row.channel) { reject('channel_mismatch'); continue; }
    }
    if (!locationIds.has(row.locationId)) { reject('unknown_location'); continue; }
    rows.push(row);
  }
  return { campaigns, locations, rows, rowsRead: raw.length, rejected };
}
