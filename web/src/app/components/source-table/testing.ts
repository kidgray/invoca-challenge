import type { OutcomesBySourceDto, RateDto, SourceMetrics } from '@contracts/api.js';

const rate = (value: number | null): RateDto => ({
  value,
  n: 100,
  ciLow: value === null ? null : Math.max(0, value - 0.05),
  ciHigh: value === null ? null : Math.min(1, value + 0.05),
  lowSample: false,
  provisional: false,
});

export function metrics(
  key: string,
  label: string,
  level: SourceMetrics['level'],
  calls: number,
  extra: { booking?: number | null; budget?: number | null; children?: SourceMetrics[] } = {},
): SourceMetrics {
  return {
    key,
    label,
    level,
    calls,
    outcomes: { booked: calls, qualified_lead: 0, not_qualified: 0, missed: 0, voicemail: 0, pending: 0 },
    answerRate: rate(0.8),
    bookingRate: rate(extra.booking === undefined ? 0.3 : extra.booking),
    qualifiedRate: rate(0.5),
    revenueUsd: calls * 10,
    budgetPerBookingUsd: extra.budget === undefined ? 100 : extra.budget,
    children: extra.children ?? [],
  } as unknown as SourceMetrics;
}

export const paidSearch = metrics('paid_search', 'Paid search', 'channel', 300, {
  children: [
    metrics('cmp_01', 'Brand', 'campaign', 100),
    metrics('cmp_02', 'Generic', 'campaign', 150),
    metrics('paid_search/none', 'No campaign', 'campaign', 50),
  ],
});
export const social = metrics('social', 'Social', 'channel', 200, {
  children: [metrics('cmp_03', 'Retarget', 'campaign', 200)],
});
export const direct = metrics('direct', 'Direct', 'channel', 100);

export const dto = (rows: SourceMetrics[]): OutcomesBySourceDto =>
  ({
    from: '2026-10-23T00:00:00Z',
    to: '2026-10-30T02:22:51Z',
    tz: 'UTC',
    rows,
    totals: metrics('all', 'All sources', 'total', 600),
  }) as unknown as OutcomesBySourceDto;
