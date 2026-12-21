import type { ActivityEntryDto, ActivityPageDto, Envelope } from '@contracts/api.js';
import type { CallDto } from '@contracts/domain.js';
import type { ServerMessage } from '@contracts/messages.js';

type CallUpserted = Extract<ServerMessage, { type: 'call.upserted' }>;

/** design §7.3: the client keeps the most recent 100 entries. */
export const FEED_LIMIT = 100;

export interface FeedState {
  epoch: number | null;
  /** The newest `seq` already reflected in `entries`; anything at or below it is a duplicate. */
  highWater: number;
  entries: ActivityEntryDto[];
  /** call.upserted messages received while waiting for a snapshot. */
  buffered: ServerMessage[];
  ready: boolean;
}

const KIND: Record<CallUpserted['change'], ActivityEntryDto['kind']> = {
  created: 'new_call',
  outcome_resolved: 'outcome_arrived',
  updated: 'call_updated',
};

export function initialFeed(): FeedState {
  return { epoch: null, highWater: 0, entries: [], buffered: [], ready: false };
}

/** A resync keeps the entries on screen but buffers events until the new snapshot lands (design §6.3). */
export function awaitSnapshot(s: FeedState): FeedState {
  // Events received before the request was sent are already in its snapshot.
  return { ...s, buffered: [], ready: false };
}

/**
 * design §6.3: the snapshot carries the seq high-water mark at query time, so buffered events
 * at or below it are already in it and those above it are applied on top, oldest first.
 * `matches` is a parameter because the range to match against comes from this snapshot.
 */
export function applySnapshot(s: FeedState, page: Envelope<ActivityPageDto>, matches: (call: CallDto) => boolean): FeedState {
  const epoch = page.meta.replayEpoch;
  const newer = s.buffered
    .filter((m): m is CallUpserted => m.type === 'call.upserted' && m.replayEpoch === epoch)
    .sort((a, b) => a.seq - b.seq);
  let next: FeedState = { epoch, highWater: page.meta.seq, entries: page.data.entries.slice(0, FEED_LIMIT), buffered: [], ready: true };
  for (const m of newer) next = applyMessage(next, m, matches);
  return next;
}

export function applyMessage(s: FeedState, m: ServerMessage, matches: (call: CallDto) => boolean): FeedState {
  // design §6.3: a different epoch means a reload; nothing from the old one may stay on screen.
  if (s.epoch !== null && m.replayEpoch !== s.epoch) {
    return applyMessage({ ...initialFeed(), epoch: m.replayEpoch }, m, matches);
  }
  if (m.type !== 'call.upserted') return s;
  if (!s.ready) return { ...s, buffered: [...s.buffered, m] };
  if (m.seq <= s.highWater) return s;
  if (!matches(m.call)) {
    // design §7.3: filters ask about a call's current state, so a call that stops matching leaves the feed.
    const entries = s.entries.filter((e) => e.call.callId !== m.call.callId);
    return entries.length === s.entries.length ? s : { ...s, entries };
  }
  const entry: ActivityEntryDto = { seq: m.seq, kind: KIND[m.change], at: m.call.updatedAt, call: m.call };
  return { ...s, highWater: m.seq, entries: [entry, ...s.entries].slice(0, FEED_LIMIT) };
}

/**
 * design §7.3: a late outcome can make a call match the filters for the first time (outcome=booked,
 * say). Its arrival entry then belongs in the feed too, and only a fresh snapshot can supply it.
 * If the call matched while pending as well, its arrival is simply older than the entries kept.
 */
export function revealsEarlierEntries(s: FeedState, m: ServerMessage, matches: (call: CallDto) => boolean): boolean {
  if (!s.ready || m.type !== 'call.upserted' || m.change !== 'outcome_resolved') return false;
  if (m.replayEpoch !== s.epoch || m.seq <= s.highWater) return false;
  return matches(m.call)
    && !matches({ ...m.call, outcome: 'pending', revenueUsd: null })
    && !s.entries.some((e) => e.call.callId === m.call.callId);
}
