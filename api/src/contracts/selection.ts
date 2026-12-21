import { CHANNELS, CHANNEL_LABELS, type CallDto, type Channel, type OutcomeOrPending } from './domain.js';

// design §8: 'paid_search' | 'paid_search/cmp_02' | 'organic/none'
export type SourceKey = string;

export interface Selection { from: string; to: string; sources: SourceKey[]; outcomes: OutcomeOrPending[]; q: string }

export function parseSourceKey(key: string): { channel: Channel; campaign: string | 'none' | null } | null {
  const parts = key.split('/');
  if (parts.length > 2) return null;
  const [channel, campaign] = parts;
  if (!channel || !(CHANNELS as readonly string[]).includes(channel)) return null;
  if (campaign === undefined) return { channel: channel as Channel, campaign: null };
  if (campaign === '') return null;
  return { channel: channel as Channel, campaign };
}

export function sourceKeyOf(call: Pick<CallDto, 'channel' | 'campaignId'>): { channel: Channel; campaign: SourceKey } {
  return { channel: call.channel, campaign: `${call.channel}/${call.campaignId ?? 'none'}` };
}

export function matchesSelection(call: CallDto, sel: Selection, opts?: { ignoreOutcome?: boolean }): boolean {
  // Half-open [from, to): ISO UTC strings of equal shape compare as instants.
  const t = Date.parse(call.startedAt);
  if (!(t >= Date.parse(sel.from) && t < Date.parse(sel.to))) return false;

  if (sel.sources.length > 0) {
    const { channel, campaign } = sourceKeyOf(call);
    if (!sel.sources.some((s) => s === channel || s === campaign)) return false;
  }

  if (!opts?.ignoreOutcome && sel.outcomes.length > 0 && !sel.outcomes.includes(call.outcome)) return false;

  const q = sel.q.trim().toLowerCase();
  if (q === '') return true;
  const haystack = [call.campaignName, CHANNEL_LABELS[call.channel], call.locationName, call.trackingNumber, call.callId];
  return haystack.some((h) => h !== null && h.toLowerCase().includes(q));
}
