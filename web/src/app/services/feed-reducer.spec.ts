import type { ActivityEntryDto, ActivityPageDto, Envelope } from '@contracts/api.js';
import type { CallDto } from '@contracts/domain.js';
import type { ServerMessage } from '@contracts/messages.js';
import { applyMessage, applySnapshot, awaitSnapshot, FEED_LIMIT, initialFeed, revealsEarlierEntries, type FeedState } from './feed-reducer';

const call = (id: string, c: Partial<CallDto> = {}): CallDto => ({
  callId: id, startedAt: '2026-10-29T15:00:00Z', endedAt: '2026-10-29T15:05:00Z', durationSeconds: 300,
  callerNumberHash: 'h_abc', trackingNumber: '+1-555-0101', campaignId: 'cmp_02', campaignName: 'Search - Core Services',
  channel: 'paid_search', locationId: 'loc_01', locationName: 'Northside Office', answered: true, outcome: 'pending',
  revenueUsd: null, agentId: 'agt_01', updatedAt: '2026-10-29T15:06:00Z', ...c,
});

const common = (epoch: number) =>
  ({ v: 1, replayEpoch: epoch, emittedAt: '2026-12-20T00:00:00.000Z', asOf: '2026-10-29T15:10:00.000Z', dataNow: '2026-10-29T15:10:00.000Z' }) as const;

const upsert = (
  seq: number,
  o: { epoch?: number; change?: 'created' | 'outcome_resolved' | 'updated'; call?: CallDto } = {},
): ServerMessage => ({ ...common(o.epoch ?? 1), type: 'call.upserted', seq, change: o.change ?? 'created', call: o.call ?? call(`c${seq}`) });

const entry = (seq: number): ActivityEntryDto => ({ seq, kind: 'new_call', at: '2026-10-29T15:06:00Z', call: call(`c${seq}`) });

const page = (seq: number, entries: ActivityEntryDto[], epoch = 1): Envelope<ActivityPageDto> => ({
  meta: {
    asOf: '2026-10-29T15:10:00.000Z', dataNow: '2026-10-29T15:10:00.000Z', replayEpoch: epoch, seq,
    provisionalFrom: '2026-10-26T15:10:00.000Z', replayState: 'replaying',
  },
  data: { from: '2026-10-23T00:00:00.000Z', to: '2026-10-30T00:00:00.000Z', entries, nextCursor: null },
});

const all = (): boolean => true;
const seqs = (s: FeedState): number[] => s.entries.map((e) => e.seq);
const descending = (from: number, count: number): ActivityEntryDto[] => Array.from({ length: count }, (_, i) => entry(from - i));

describe('feed reducer', () => {
  it('starts empty and not ready', () => {
    expect(initialFeed()).toEqual({ epoch: null, highWater: 0, entries: [], buffered: [], ready: false });
  });

  it('buffers messages until the snapshot, then applies only those above its high-water mark, in seq order', () => {
    let s = initialFeed();
    for (const m of [upsert(3), upsert(4), upsert(6), upsert(5)]) s = applyMessage(s, m, all);
    expect(s.entries).toEqual([]);
    expect(s.buffered).toHaveLength(4);

    // The snapshot already holds 3 and 4 (meta.seq = 4): no duplicates, and 5 and 6 are not lost.
    s = applySnapshot(s, page(4, [entry(4), entry(3), entry(1)]), all);
    expect(seqs(s)).toEqual([6, 5, 4, 3, 1]);
    expect(s).toMatchObject({ epoch: 1, highWater: 6, buffered: [], ready: true });
  });

  it('ignores messages at or below the high-water mark once live', () => {
    let s = applySnapshot(initialFeed(), page(4, [entry(4)]), all);
    expect(applyMessage(s, upsert(4), all)).toBe(s);
    s = applyMessage(s, upsert(5), all);
    expect(applyMessage(s, upsert(5), all)).toBe(s);
    expect(seqs(s)).toEqual([5, 4]);
  });

  it('maps change kinds to entry kinds and stamps entries with the call update time', () => {
    let s = applySnapshot(initialFeed(), page(0, []), all);
    s = applyMessage(s, upsert(1, { change: 'created' }), all);
    s = applyMessage(s, upsert(2, { change: 'outcome_resolved', call: call('c1', { outcome: 'booked', updatedAt: '2026-10-31T09:00:00Z' }) }), all);
    s = applyMessage(s, upsert(3, { change: 'updated' }), all);
    expect(s.entries.map((e) => e.kind)).toEqual(['call_updated', 'outcome_arrived', 'new_call']);
    expect(s.entries[1]).toMatchObject({ seq: 2, at: '2026-10-31T09:00:00Z', call: { callId: 'c1', outcome: 'booked' } });
  });

  it('ignores a call.upserted whose call does not match, live and when replaying the buffer', () => {
    const paidOnly = (c: CallDto): boolean => c.channel === 'paid_search';
    let s = applyMessage(initialFeed(), upsert(5, { call: call('c5', { channel: 'organic' }) }), paidOnly);
    s = applyMessage(s, upsert(6), paidOnly);
    s = applySnapshot(s, page(4, [entry(4)]), paidOnly);
    expect(seqs(s)).toEqual([6, 4]);

    const live = applyMessage(s, upsert(7, { call: call('c7', { channel: 'social' }) }), paidOnly);
    expect(seqs(live)).toEqual([6, 4]);
  });

  it('drops the entries of a call that stops matching, because filters follow its current state (design §7.3)', () => {
    const pendingOnly = (c: CallDto): boolean => c.outcome === 'pending';
    const booked = upsert(5, { change: 'outcome_resolved', call: call('c3', { outcome: 'booked', revenueUsd: 450 }) });
    let s = applySnapshot(initialFeed(), page(4, [entry(4), entry(3)]), pendingOnly);
    s = applyMessage(s, booked, pendingOnly);
    expect(seqs(s)).toEqual([4]);
    // A change for a call that is not in the feed changes nothing.
    expect(applyMessage(s, upsert(6, { call: call('c9', { outcome: 'missed' }) }), pendingOnly)).toBe(s);

    // The same holds when the change was buffered behind the snapshot.
    let b = applyMessage(initialFeed(), booked, pendingOnly);
    b = applySnapshot(b, page(4, [entry(4), entry(3)]), pendingOnly);
    expect(seqs(b)).toEqual([4]);
  });

  it(`caps the feed at ${FEED_LIMIT} entries, newest first`, () => {
    expect(FEED_LIMIT).toBe(100);
    let s = applyMessage(initialFeed(), upsert(101), all);
    s = applySnapshot(s, page(100, descending(100, 100)), all);
    expect(s.entries).toHaveLength(100);
    expect([s.entries[0]?.seq, s.entries[99]?.seq]).toEqual([101, 2]);

    s = applyMessage(s, upsert(102), all);
    expect(s.entries).toHaveLength(100);
    expect([s.entries[0]?.seq, s.entries[99]?.seq]).toEqual([102, 3]);
  });

  it('leaves the state untouched for messages that carry no call', () => {
    const s = applySnapshot(initialFeed(), page(4, [entry(4)]), all);
    const tick: ServerMessage = { ...common(1), type: 'clock.tick' };
    const finished: ServerMessage = { ...common(1), type: 'replay.finished' };
    expect(applyMessage(s, tick, all)).toBe(s);
    expect(applyMessage(s, finished, all)).toBe(s);
  });

  it('clears the entries on an epoch change and waits for a snapshot of the new epoch', () => {
    let s = applySnapshot(initialFeed(), page(8, [entry(8), entry(7)]), all);
    s = applyMessage(s, { ...common(2), type: 'replay.reloaded' }, all);
    expect(s).toEqual({ epoch: 2, highWater: 0, entries: [], buffered: [], ready: false });

    s = applyMessage(s, upsert(3, { epoch: 2 }), all);
    s = applySnapshot(s, page(2, [entry(2), entry(1)], 2), all);
    expect(seqs(s)).toEqual([3, 2, 1]);
    expect(s.epoch).toBe(2);
  });

  it('resets on any message from another epoch, keeping that message if it is a call', () => {
    let s = applySnapshot(initialFeed(), page(8, [entry(8)]), all);
    s = applyMessage(s, upsert(1, { epoch: 2 }), all);
    expect(s).toMatchObject({ epoch: 2, entries: [], ready: false });
    expect(s.buffered).toHaveLength(1);
  });

  it('drops buffered messages from another epoch when the snapshot lands', () => {
    let s = applyMessage(initialFeed(), upsert(9, { epoch: 1 }), all);
    s = applySnapshot(s, page(2, [entry(2)], 2), all);
    expect(seqs(s)).toEqual([2]);
  });

  it('keeps entries while awaiting a resync snapshot, then replaces them with it', () => {
    let s = applySnapshot(initialFeed(), page(4, [entry(4), entry(3)]), all);
    s = awaitSnapshot(s);
    expect(s).toMatchObject({ ready: false, buffered: [] });
    expect(seqs(s)).toEqual([4, 3]);

    // An event that lands while the request is in flight is buffered, not lost when the snapshot replaces the entries.
    s = applyMessage(s, upsert(9), all);
    expect(seqs(s)).toEqual([4, 3]);
    s = applySnapshot(s, page(8, [entry(8), entry(6)]), all);
    expect(seqs(s)).toEqual([9, 8, 6]);
  });

  describe('revealsEarlierEntries', () => {
    const bookedOnly = (c: CallDto): boolean => c.outcome === 'booked';
    const resolved = (seq: number, id: string, epoch = 1): ServerMessage =>
      upsert(seq, { epoch, change: 'outcome_resolved', call: call(id, { outcome: 'booked', revenueUsd: 450 }) });
    const live = applySnapshot(initialFeed(), page(4, [entry(4)]), bookedOnly);

    it('is true for a late outcome that makes a call match for the first time', () => {
      expect(revealsEarlierEntries(live, resolved(5, 'c7'), bookedOnly)).toBe(true);
    });

    it('is false when the call is already in the feed', () => {
      const withCall = applyMessage(live, resolved(5, 'c7'), bookedOnly);
      expect(revealsEarlierEntries(withCall, resolved(6, 'c7'), bookedOnly)).toBe(false);
    });

    it('is false when the call matched while pending too: its arrival is just older than the entries kept', () => {
      expect(revealsEarlierEntries(live, resolved(5, 'c7'), all)).toBe(false);
    });

    it('is false for other changes, duplicates, another epoch, or before the snapshot', () => {
      const created = upsert(5, { call: call('c7', { outcome: 'booked' }) });
      expect(revealsEarlierEntries(live, created, bookedOnly)).toBe(false);
      expect(revealsEarlierEntries(live, resolved(4, 'c7'), bookedOnly)).toBe(false);
      expect(revealsEarlierEntries(live, resolved(5, 'c7', 2), bookedOnly)).toBe(false);
      expect(revealsEarlierEntries(initialFeed(), resolved(5, 'c7'), bookedOnly)).toBe(false);
    });
  });
});
