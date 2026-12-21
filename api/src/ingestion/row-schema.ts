import { z } from 'zod';
import { CHANNELS, OUTCOMES, type Channel, type Outcome } from '../contracts/domain.js';

export interface CallRow {
  callId: string; startedAt: string; endedAt: string; durationSeconds: number;
  callerNumberHash: string; trackingNumber: string;
  campaignId: string | null; channel: Channel; locationId: string;
  answered: boolean; outcome: Outcome | null; revenueUsd: number | null;
  agentId: string | null; updatedAt: string;
}

export interface Campaign { campaignId: string; name: string; channel: Channel; dailyBudgetUsd: number }
export interface Location { locationId: string; name: string; timezone: string }

// design §4.1: an empty cell means "not known", never an empty string.
const emptyToNull = (v: unknown): unknown => (v === '' ? null : v);
const nonEmpty = z.string().min(1);
const optionalString = z.preprocess(emptyToNull, z.string().nullable());
const number = z.string().regex(/^\d+(\.\d+)?$/).transform(Number);

export const callRowSchema = z.object({
  callId: nonEmpty,
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime(),
  durationSeconds: z.string().regex(/^\d+$/).transform(Number),
  callerNumberHash: nonEmpty,
  trackingNumber: nonEmpty,
  campaignId: optionalString,
  channel: z.enum(CHANNELS),
  locationId: nonEmpty,
  answered: z.enum(['true', 'false']).transform((v) => v === 'true'),
  outcome: z.preprocess(emptyToNull, z.enum(OUTCOMES).nullable()),
  revenueUsd: z.preprocess(emptyToNull, number.nullable()),
  agentId: optionalString,
  updatedAt: z.iso.datetime(),
});

export const campaignSchema = z.object({
  campaignId: nonEmpty,
  name: nonEmpty,
  channel: z.enum(CHANNELS),
  dailyBudgetUsd: number,
});

export const locationSchema = z.object({
  locationId: nonEmpty,
  name: nonEmpty,
  timezone: nonEmpty,
});

const TIMESTAMP_FIELDS = new Set(['startedAt', 'endedAt', 'updatedAt']);

/** Maps the first zod issue's path to a rejection key (design §4.1). */
export function rejectionReason(error: z.ZodError): string {
  const field = String(error.issues[0]?.path[0] ?? 'row');
  if (TIMESTAMP_FIELDS.has(field)) return 'invalid_timestamp';
  return `invalid_${field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}`;
}
