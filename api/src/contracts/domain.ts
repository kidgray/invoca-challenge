export const OUTCOMES = ['booked', 'qualified_lead', 'not_qualified', 'missed', 'voicemail'] as const;
export type Outcome = (typeof OUTCOMES)[number];
export type OutcomeOrPending = Outcome | 'pending';
export const OUTCOME_FILTER_VALUES: readonly OutcomeOrPending[] = [...OUTCOMES, 'pending'];

export const CHANNELS = ['paid_search', 'social', 'display', 'organic', 'direct', 'referral'] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABELS: Record<Channel, string> = {
  paid_search: 'Paid search',
  social: 'Social',
  display: 'Display',
  organic: 'Organic',
  direct: 'Direct',
  referral: 'Referral',
};

export type ChangeKind = 'created' | 'outcome_resolved' | 'updated' | 'unchanged';

export interface CallDto {
  callId: string; startedAt: string; endedAt: string; durationSeconds: number;
  callerNumberHash: string; trackingNumber: string;
  campaignId: string | null; campaignName: string | null; channel: Channel;
  locationId: string; locationName: string;
  answered: boolean; outcome: OutcomeOrPending; revenueUsd: number | null;
  agentId: string | null; updatedAt: string;
}
