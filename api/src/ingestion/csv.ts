import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parse } from 'csv-parse/sync';
import type { z } from 'zod';
import {
  callRowSchema, campaignSchema, locationSchema, rejectionReason,
  type CallRow, type Campaign, type Location,
} from './row-schema.js';

export type { CallRow, Campaign, Location };

export interface Dataset {
  campaigns: Campaign[]; locations: Location[]; rows: CallRow[];
  rowsRead: number; rejected: Record<string, number>;
}

type CsvRecord = Record<string, string>;

// `bom: true` strips a UTF-8 byte-order mark, which would otherwise glue itself to the first column
// name and make every row fail on a missing field (design §4.1).
const PARSE_OPTIONS = { columns: true, skip_empty_lines: true, bom: true } as const;

function readCsv(path: string): CsvRecord[] {
  return parse(readFileSync(path, 'utf8'), PARSE_OPTIONS) as CsvRecord[];
}

// CSV header -> schema field name.
function fieldName(header: string): string {
  return header === 'marketing_channel' ? 'channel' : header.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
}

function camel(record: CsvRecord): CsvRecord {
  const out: CsvRecord = {};
  for (const [k, v] of Object.entries(record)) out[fieldName(k)] = v;
  return out;
}

// Reference data is trusted input, so a bad row aborts startup. The message names the file, the line and
// the CSV column, so the author can fix the row without reading a raw schema dump (design §4.1).
function parseReference<T>(path: string, schema: z.ZodType<T>): T[] {
  const file = basename(path);
  const parsed = parse(readFileSync(path, 'utf8'), { ...PARSE_OPTIONS, info: true }) as Array<{ record: CsvRecord; info: { lines: number } }>;
  return parsed.map(({ record, info }) => {
    const result = schema.safeParse(camel(record));
    if (result.success) return result.data;
    const detail = result.error.issues.map((issue) => {
      const field = String(issue.path[0] ?? 'row');
      const column = Object.keys(record).find((k) => fieldName(k) === field) ?? field;
      return `${column}: ${issue.message}`;
    }).join('; ');
    throw new Error(`${file} line ${info.lines}: ${detail}`);
  });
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
    // Revenue exists only on a booked call, and a call cannot end before it starts (design §4.1). Timestamps
    // are normalised to one ISO precision by the schema, so string order is time order.
    if (row.revenueUsd !== null && row.outcome !== 'booked') { reject('revenue_without_booking'); continue; }
    if (row.endedAt < row.startedAt) { reject('ended_before_started'); continue; }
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
