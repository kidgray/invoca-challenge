import type { OutcomesBySourceDto, SourceMetrics, VolumeBucketDto, VolumeDto } from '../contracts/api.js';
import { CHANNELS, CHANNEL_LABELS, OUTCOMES, type CallDto, type Channel, type OutcomeOrPending } from '../contracts/domain.js';
import { matchesSelection, sourceKeyOf, type Selection } from '../contracts/selection.js';
import type { Campaign } from '../ingestion/row-schema.js';
import { buildRate } from './stats.js';
import { budgetDays, buildBuckets } from './time.js';

export interface MetricsContext { campaigns: Campaign[]; tz: string; dataNow: string; provisionalFrom: string }

function zeroOutcomes(): Record<OutcomeOrPending, number> {
  return { booked: 0, qualified_lead: 0, not_qualified: 0, missed: 0, voicemail: 0, pending: 0 };
}

// design §10 / FR-4: the outcome filter narrows counts (count set) but rates are computed over
// every outcome (rate set), otherwise filtering to "booked" would read as a 100% booking rate.
interface Acc {
  rateCalls: number; answered: number; booked: number; qualified: number; pending: number;
  calls: number; outcomes: Record<OutcomeOrPending, number>; revenueUsd: number;
}

function newAcc(): Acc {
  return { rateCalls: 0, answered: 0, booked: 0, qualified: 0, pending: 0, calls: 0, outcomes: zeroOutcomes(), revenueUsd: 0 };
}

function addTo(acc: Acc, call: CallDto, inCountSet: boolean): void {
  acc.rateCalls += 1;
  if (call.answered) acc.answered += 1;
  if (call.outcome === 'pending') acc.pending += 1;
  if (call.outcome === 'booked') acc.booked += 1;
  if (call.outcome === 'booked' || call.outcome === 'qualified_lead') acc.qualified += 1;
  if (inCountSet) {
    acc.calls += 1;
    acc.outcomes[call.outcome] += 1;
    acc.revenueUsd += call.revenueUsd ?? 0;
  }
}

function sourceInScope(sel: Selection, c: Campaign): boolean {
  return sel.sources.length === 0 || sel.sources.includes(c.channel) || sel.sources.includes(`${c.channel}/${c.campaignId}`);
}

export function outcomesBySource(calls: CallDto[], sel: Selection, ctx: MetricsContext): OutcomesBySourceDto {
  const total = newAcc();
  const byChannel = new Map<Channel, Acc>();
  const byCampaign = new Map<string, Acc>();
  const accFor = <K>(map: Map<K, Acc>, key: K): Acc => {
    let a = map.get(key);
    if (!a) { a = newAcc(); map.set(key, a); }
    return a;
  };

  for (const call of calls) {
    if (!matchesSelection(call, sel, { ignoreOutcome: true })) continue;
    const inCount = sel.outcomes.length === 0 || sel.outcomes.includes(call.outcome);
    const { channel, campaign } = sourceKeyOf(call);
    addTo(total, call, inCount);
    addTo(accFor(byChannel, channel), call, inCount);
    addTo(accFor(byCampaign, campaign), call, inCount);
  }

  const provisional = Date.parse(sel.to) > Date.parse(ctx.provisionalFrom);
  const days = budgetDays(sel.from, sel.to, ctx.dataNow);
  const textSearch = sel.q.trim() !== '';

  // design §10.1: a budget belongs to a campaign, so it can't be apportioned to a free-text search.
  const budgetPerBooking = (scope: Campaign[]): number | null => {
    if (textSearch) return null;
    const budgeted = scope.filter((c) => c.dailyBudgetUsd > 0 && sourceInScope(sel, c));
    const budget = budgeted.reduce((s, c) => s + c.dailyBudgetUsd, 0);
    const booked = budgeted.reduce((s, c) => s + (byCampaign.get(`${c.channel}/${c.campaignId}`)?.booked ?? 0), 0);
    if (budget === 0 || booked === 0) return null;
    return (budget * days) / booked;
  };

  const toMetrics = (
    key: string, label: string, level: SourceMetrics['level'], a: Acc, scope: Campaign[], children: SourceMetrics[],
  ): SourceMetrics => {
    const known = a.rateCalls - a.pending;
    return {
      key, label, level,
      calls: a.calls, outcomes: a.outcomes,
      answerRate: buildRate(a.answered, a.rateCalls, provisional),
      bookingRate: buildRate(a.booked, known, provisional),
      qualifiedRate: buildRate(a.qualified, known, provisional),
      revenueUsd: a.revenueUsd,
      budgetPerBookingUsd: budgetPerBooking(scope),
      children,
    };
  };

  const rows: SourceMetrics[] = [];
  for (const channel of CHANNELS) {
    const chAcc = byChannel.get(channel);
    if (!chAcc) continue;
    const chCampaigns = ctx.campaigns.filter((c) => c.channel === channel);
    const children: SourceMetrics[] = [];
    for (const c of chCampaigns) {
      const key = `${channel}/${c.campaignId}`;
      const a = byCampaign.get(key);
      if (a) children.push(toMetrics(key, c.name, 'campaign', a, [c], []));
    }
    const none = byCampaign.get(`${channel}/none`);
    if (none) children.push(toMetrics(`${channel}/none`, 'No campaign', 'campaign', none, [], []));
    rows.push(toMetrics(channel, CHANNEL_LABELS[channel], 'channel', chAcc, chCampaigns, children));
  }

  return {
    from: sel.from, to: sel.to, tz: ctx.tz, rows,
    totals: toMetrics('all', 'All sources', 'total', total, ctx.campaigns, []),
  };
}

export function volume(calls: CallDto[], sel: Selection, interval: 'hour' | 'day', ctx: MetricsContext): VolumeDto {
  const dataNow = Date.parse(ctx.dataNow);
  const provisionalFrom = Date.parse(ctx.provisionalFrom);
  const spans = buildBuckets(sel.from, sel.to, interval, ctx.tz);
  const starts = spans.map((s) => Date.parse(s.start));
  const buckets: VolumeBucketDto[] = spans.map((s) => ({
    start: s.start, end: s.end, calls: 0, byOutcome: zeroOutcomes(),
    partial: Date.parse(s.end) > dataNow, provisional: Date.parse(s.end) > provisionalFrom,
  }));

  for (const call of calls) {
    if (!matchesSelection(call, sel)) continue;
    const t = Date.parse(call.startedAt);
    // Buckets are contiguous and ascending, so the last start <= t is the owner (end is exclusive).
    let lo = 0, hi = starts.length - 1, idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid]! <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    const b = buckets[idx];
    if (!b || t >= Date.parse(b.end)) continue;
    b.calls += 1;
    b.byOutcome[call.outcome] += 1;
  }
  return { interval, tz: ctx.tz, from: sel.from, to: sel.to, buckets };
}
