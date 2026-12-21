import { describe, expect, it } from 'vitest';
import type { CallDto, Channel, OutcomeOrPending } from '../contracts/domain.js';
import type { Selection } from '../contracts/selection.js';
import type { Campaign } from '../ingestion/row-schema.js';
import { outcomesBySource, volume, type MetricsContext } from './metrics.js';

const campaigns: Campaign[] = [
  { campaignId: 'cmp_02', name: 'Search Brand', channel: 'paid_search', dailyBudgetUsd: 400 },
  { campaignId: 'cmp_06', name: 'Display Retarget', channel: 'display', dailyBudgetUsd: 100 },
  { campaignId: 'cmp_08', name: 'Organic Blog', channel: 'organic', dailyBudgetUsd: 0 },
];

let n = 0;
function call(channel: Channel, campaignId: string | null, outcome: OutcomeOrPending): CallDto {
  n += 1;
  const camp = campaigns.find((c) => c.campaignId === campaignId);
  return {
    callId: `c${n}`, startedAt: '2026-10-29T15:00:00.000Z', endedAt: '2026-10-29T15:05:00.000Z', durationSeconds: 300,
    callerNumberHash: 'h', trackingNumber: '+1-555-0102', campaignId, campaignName: camp?.name ?? null, channel,
    locationId: 'loc_1', locationName: 'HQ', answered: outcome !== 'missed' && outcome !== 'voicemail',
    outcome, revenueUsd: outcome === 'booked' ? 100 : null, agentId: null, updatedAt: '2026-10-29T15:05:00.000Z',
  };
}

const calls: CallDto[] = [
  call('paid_search', 'cmp_02', 'booked'), call('paid_search', 'cmp_02', 'booked'),
  call('paid_search', 'cmp_02', 'missed'), call('paid_search', 'cmp_02', 'pending'),
  call('organic', 'cmp_08', 'qualified_lead'), call('organic', 'cmp_08', 'not_qualified'),
  call('organic', 'cmp_08', 'voicemail'),
  call('organic', null, 'booked'), call('organic', null, 'not_qualified'),
  call('display', 'cmp_06', 'missed'),
];

const sel: Selection = { from: '2026-10-29T00:00:00.000Z', to: '2026-10-30T00:00:00.000Z', sources: [], outcomes: [], q: '' };
const ctx: MetricsContext = {
  campaigns, tz: 'America/New_York', dataNow: '2026-10-30T00:00:00.000Z', provisionalFrom: '2026-10-27T00:00:00.000Z',
};

describe('outcomesBySource', () => {
  it('totals count all calls and use known outcomes for booking rate', () => {
    const { totals } = outcomesBySource(calls, sel, ctx);
    expect(totals.calls).toBe(10);
    expect(totals.outcomes.pending).toBe(1);
    expect(totals.bookingRate.n).toBe(9);
    expect(totals.bookingRate.value).toBeCloseTo(3 / 9);
    expect(totals.bookingRate.provisional).toBe(true);
    expect(totals.revenueUsd).toBe(300);
  });
  it('nests campaigns and a No campaign row under the channel', () => {
    const { rows } = outcomesBySource(calls, sel, ctx);
    expect(rows.map((r) => r.key)).toEqual(['paid_search', 'display', 'organic']);
    const organic = rows.find((r) => r.key === 'organic')!;
    expect(organic.children.map((c) => [c.key, c.label])).toEqual([
      ['organic/cmp_08', 'Organic Blog'],
      ['organic/none', 'No campaign'],
    ]);
    expect(organic.children[0]!.children).toEqual([]);
  });
  it('outcome filter narrows counts but not rates (FR-4)', () => {
    const { totals } = outcomesBySource(calls, { ...sel, outcomes: ['booked'] }, ctx);
    expect(totals.calls).toBe(3);
    expect(totals.bookingRate.value).toBeCloseTo(3 / 9);
  });
  it('budget per booking: null for zero-budget channel, campaign and totals follow the budget scope rules (design §10.1)', () => {
    const { rows, totals } = outcomesBySource(calls, sel, ctx);
    expect(rows.find((r) => r.key === 'organic')!.budgetPerBookingUsd).toBeNull();
    const search = rows.find((r) => r.key === 'paid_search')!;
    expect(search.children[0]!.budgetPerBookingUsd).toBe(200);
    expect(search.budgetPerBookingUsd).toBe(200);
    // display has a budget but no bookings
    expect(rows.find((r) => r.key === 'display')!.budgetPerBookingUsd).toBeNull();
    // (400 + 100) * 1 / 2 bookings from budgeted campaigns
    expect(totals.budgetPerBookingUsd).toBe(250);
  });
  it('budget scope follows the source filter', () => {
    const { totals } = outcomesBySource(calls, { ...sel, sources: ['display'] }, ctx);
    expect(totals.budgetPerBookingUsd).toBeNull();
  });
  it('budget per booking is null for a text search', () => {
    const { totals, rows } = outcomesBySource(calls, { ...sel, q: 'Search Brand' }, ctx);
    expect(totals.calls).toBe(4);
    expect(totals.budgetPerBookingUsd).toBeNull();
    expect(rows[0]!.budgetPerBookingUsd).toBeNull();
  });
  it('a selection that matches nothing has no rows and null rates', () => {
    const { rows, totals } = outcomesBySource(calls, { ...sel, q: 'zzz' }, ctx);
    expect(rows).toEqual([]);
    expect(totals.calls).toBe(0);
    expect(totals.bookingRate.value).toBeNull();
    expect(totals.answerRate.value).toBeNull();
    expect(totals.budgetPerBookingUsd).toBeNull();
  });
  it('rates are not provisional when the range ended before provisionalFrom', () => {
    const { totals } = outcomesBySource(calls, sel, { ...ctx, provisionalFrom: '2026-10-30T00:00:00.000Z' });
    expect(totals.bookingRate.provisional).toBe(false);
  });
});

describe('outcomesBySource budget scope and filtered rows', () => {
  const two: Campaign[] = [
    { campaignId: 'cmp_02', name: 'Search Brand', channel: 'paid_search', dailyBudgetUsd: 400 },
    { campaignId: 'cmp_03', name: 'Search Generic', channel: 'paid_search', dailyBudgetUsd: 300 },
  ];
  const sc: MetricsContext = { ...ctx, campaigns: two };
  const data: CallDto[] = [
    call('paid_search', 'cmp_02', 'booked'), call('paid_search', 'cmp_02', 'booked'), call('paid_search', 'cmp_03', 'booked'),
  ];
  it('a channel source spans every budgeted campaign in it: (400 + 300) / 3 bookings', () => {
    const { totals } = outcomesBySource(data, { ...sel, sources: ['paid_search'] }, sc);
    expect(totals.budgetPerBookingUsd).toBeCloseTo(700 / 3);
  });
  it('a campaign source is scoped to that campaign alone: 400 / 2 bookings', () => {
    const { totals } = outcomesBySource(data, { ...sel, sources: ['paid_search/cmp_02'] }, sc);
    expect(totals.calls).toBe(2);
    expect(totals.budgetPerBookingUsd).toBe(200);
  });
  it('a channel in the rate set but outside the count set keeps its row, with zero counts and real rates', () => {
    const { rows } = outcomesBySource(calls, { ...sel, outcomes: ['booked'] }, ctx);
    const display = rows.find((r) => r.key === 'display')!;
    expect(display.calls).toBe(0);
    expect(display.outcomes.missed).toBe(0);
    expect(display.revenueUsd).toBe(0);
    // The one missed display call still counts toward the rates: answered 0 of 1, booked 0 of 1 known.
    expect(display.answerRate).toMatchObject({ n: 1, value: 0 });
    expect(display.bookingRate).toMatchObject({ n: 1, value: 0 });
  });
});

describe('volume', () => {
  const vsel: Selection = { ...sel, from: '2026-10-23T04:00:00.000Z', to: '2026-10-30T04:00:00.000Z' };
  const vctx: MetricsContext = { ...ctx, dataNow: '2026-10-30T02:22:51.000Z' };
  it('returns 7 daily buckets summing to the count set', () => {
    const v = volume(calls, vsel, 'day', vctx);
    expect(v.buckets).toHaveLength(7);
    expect(v.buckets.reduce((s, b) => s + b.calls, 0)).toBe(10);
    expect(v.buckets[6]!.calls).toBe(10);
    expect(v.buckets[6]!.byOutcome.booked).toBe(3);
    expect(v.buckets[6]!.partial).toBe(true);
    expect(v.buckets[5]!.partial).toBe(false);
    expect(v.buckets[6]!.provisional).toBe(true);
    expect(v.buckets[0]!.provisional).toBe(false);
    expect(v.from).toBe(vsel.from);
    expect(v.to).toBe(vsel.to);
  });
  it('the outcome filter narrows volume', () => {
    const v = volume(calls, { ...vsel, outcomes: ['missed'] }, 'day', vctx);
    expect(v.buckets.reduce((s, b) => s + b.calls, 0)).toBe(2);
  });

  it('assigns a call exactly on a bucket boundary to the later bucket in a half-hour-offset zone (Asia/Kolkata, hourly)', () => {
    // Asia/Kolkata is UTC+5:30, so local hours begin at :30 UTC.
    const kctx: MetricsContext = { ...ctx, tz: 'Asia/Kolkata', dataNow: '2026-10-30T00:00:00.000Z' };
    const ksel: Selection = { ...sel, from: '2026-10-28T18:30:00.000Z', to: '2026-10-29T18:30:00.000Z' };
    const at = (startedAt: string): CallDto => ({ ...call('organic', null, 'booked'), startedAt });
    const v = volume([at('2026-10-29T15:30:00.000Z'), at('2026-10-29T15:29:59.999Z'), at('2026-10-28T18:30:00.000Z')], ksel, 'hour', kctx);
    expect(v.buckets).toHaveLength(24);
    const count = (start: string) => v.buckets.find((b) => b.start === start)!.calls;
    expect(count('2026-10-29T15:30:00.000Z')).toBe(1);
    expect(count('2026-10-29T14:30:00.000Z')).toBe(1);
    expect(count('2026-10-28T18:30:00.000Z')).toBe(1);
    expect(v.buckets.reduce((sum, b) => sum + b.calls, 0)).toBe(3);
  });
});
