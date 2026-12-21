import type { CallDto, Channel, OutcomeOrPending } from './domain.js';
import type { SourceKey } from './selection.js';

export interface ResponseMeta { asOf: string; dataNow: string; replayEpoch: number; seq: number; provisionalFrom: string; replayState: 'replaying' | 'finished' }
export interface Envelope<T> { meta: ResponseMeta; data: T }
export interface RateDto { value: number | null; n: number; ciLow: number | null; ciHigh: number | null; lowSample: boolean; provisional: boolean }
export interface SourceMetrics {
  key: SourceKey | 'all'; label: string; level: 'total' | 'channel' | 'campaign';
  calls: number; outcomes: Record<OutcomeOrPending, number>; answerRate: RateDto; bookingRate: RateDto; qualifiedRate: RateDto;
  revenueUsd: number; budgetPerBookingUsd: number | null; children: SourceMetrics[];
}
export interface OutcomesBySourceDto { from: string; to: string; tz: string; rows: SourceMetrics[]; totals: SourceMetrics }
export interface VolumeBucketDto { start: string; end: string; calls: number; byOutcome: Record<OutcomeOrPending, number>; partial: boolean; provisional: boolean }
export interface VolumeDto { interval: 'hour' | 'day'; tz: string; from: string; to: string; buckets: VolumeBucketDto[] }
export interface ActivityEntryDto { seq: number; kind: 'new_call' | 'outcome_arrived' | 'call_updated'; at: string; call: CallDto }
export interface ActivityPageDto { entries: ActivityEntryDto[]; nextCursor: number | null }
export interface MetaDto {
  channels: { key: Channel; label: string }[];
  campaigns: { campaignId: string; name: string; channel: Channel; dailyBudgetUsd: number }[];
  locations: { locationId: string; name: string; timezone: string }[];
  outcomes: OutcomeOrPending[]; dataset: { firstCallAt: string; lastCallAt: string };
  dataQuality: { rowsRead: number; rowsRejected: Record<string, number> }; replay: { start: string; speed: number };
}
