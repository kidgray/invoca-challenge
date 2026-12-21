import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting, type TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { ActivityEntryDto, ActivityPageDto, Envelope } from '@contracts/api.js';
import type { CallDto } from '@contracts/domain.js';
import type { ServerMessage } from '@contracts/messages.js';
import { BehaviorSubject, Subject, type Subscription } from 'rxjs';
import { ActivityFeedService } from './activity-feed.service';
import { ApiService } from './api.service';
import { DashboardDataService, type Loadable } from './dashboard-data.service';
import type { DashboardQuery } from './dashboard-query';
import { DashboardQueryService } from './dashboard-query.service';
import type { FeedState } from './feed-reducer';
import { LiveStreamService } from './live-stream.service';

const URL = '/api/v1/activity';
const FROM = '2026-10-23T04:00:00.000Z';
const TO = '2026-10-30T04:00:00.000Z';

const call = (id: string, c: Partial<CallDto> = {}): CallDto => ({
  callId: id, startedAt: '2026-10-29T15:00:00Z', endedAt: '2026-10-29T15:05:00Z', durationSeconds: 300,
  callerNumberHash: 'h_abc', trackingNumber: '+1-555-0101', campaignId: 'cmp_02', campaignName: 'Search - Core Services',
  channel: 'paid_search', locationId: 'loc_01', locationName: 'Northside Office', answered: true, outcome: 'pending',
  revenueUsd: null, agentId: 'agt_01', updatedAt: '2026-10-29T15:06:00Z', ...c,
});
const common = (epoch: number) =>
  ({ v: 1, replayEpoch: epoch, emittedAt: '2026-12-20T00:00:00.000Z', asOf: '2026-10-29T15:10:00.000Z', dataNow: '2026-10-29T15:10:00.000Z' }) as const;
const upsert = (seq: number, o: { epoch?: number; call?: CallDto } = {}): ServerMessage =>
  ({ ...common(o.epoch ?? 1), type: 'call.upserted', seq, change: 'created', call: o.call ?? call(`c${seq}`) });
const entry = (seq: number): ActivityEntryDto => ({ seq, kind: 'new_call', at: '2026-10-29T15:06:00Z', call: call(`c${seq}`) });
const bookedCall = (id: string): CallDto => call(id, { outcome: 'booked', revenueUsd: 450, updatedAt: '2026-10-31T09:00:00Z' });
const resolved = (seq: number, id: string): ServerMessage =>
  ({ ...common(1), type: 'call.upserted', seq, change: 'outcome_resolved', call: bookedCall(id) });
const bookedEntry = (seq: number, id: string, kind: ActivityEntryDto['kind'] = 'outcome_arrived'): ActivityEntryDto =>
  ({ seq, kind, at: '2026-10-31T09:00:00Z', call: kind === 'new_call' ? call(id) : bookedCall(id) });
const page = (seq: number, entries: ActivityEntryDto[], epoch = 1, range = { from: FROM, to: TO }): Envelope<ActivityPageDto> => ({
  meta: {
    asOf: '2026-10-29T15:10:00.000Z', dataNow: '2026-10-29T15:10:00.000Z', replayEpoch: epoch, seq,
    provisionalFrom: '2026-10-26T15:10:00.000Z', replayState: 'replaying',
  },
  data: { ...range, entries, nextCursor: null },
});

const baseQuery: DashboardQuery = { preset: '7d', from: null, to: null, sources: [], outcomes: [], q: '', tz: 'America/New_York' };

describe('ActivityFeedService', () => {
  let http: HttpTestingController;
  let messages: Subject<ServerMessage>;
  let retry: Subject<void>;
  let query: BehaviorSubject<DashboardQuery>;
  let emitted: Loadable<FeedState>[];
  let sub: Subscription | undefined;

  const start = (q: Partial<DashboardQuery> = {}): void => {
    query.next({ ...baseQuery, ...q });
    sub = TestBed.inject(ActivityFeedService).feed$.subscribe((v) => emitted.push(v));
  };
  const pending = (): TestRequest => http.expectOne((r) => r.url === URL);
  const latest = (): Loadable<FeedState> => emitted[emitted.length - 1]!;
  const shown = (): number[] => {
    const v = latest();
    return v.state === 'loaded' ? v.value.entries.map((e) => e.seq) : [];
  };

  beforeEach(() => {
    messages = new Subject<ServerMessage>();
    retry = new Subject<void>();
    query = new BehaviorSubject<DashboardQuery>(baseQuery);
    emitted = [];
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: LiveStreamService, useValue: { messages$: messages.asObservable() } },
        { provide: DashboardDataService, useValue: { retry$: retry.asObservable() } },
        { provide: DashboardQueryService, useValue: { query$: query.asObservable() } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    sub?.unsubscribe();
    http.verify();
    vi.restoreAllMocks();
  });

  it('listens before it fetches, then shows the snapshot plus newer buffered events without duplicates', () => {
    const api = TestBed.inject(ApiService);
    const activity = api.activity.bind(api);
    let listeningAtFetch: boolean | undefined;
    vi.spyOn(api, 'activity').mockImplementation((...args) => {
      listeningAtFetch = messages.observed;
      return activity(...args);
    });
    start();
    expect(listeningAtFetch).toBe(true);
    const req = pending();
    expect(req.request.params.get('limit')).toBe('100');
    expect(req.request.params.get('preset')).toBe('7d');
    expect(req.request.params.has('before')).toBe(false);
    expect(latest().state).toBe('loading');

    messages.next(upsert(4)); // already in the snapshot
    messages.next(upsert(5)); // after it
    expect(latest().state).toBe('loading');
    req.flush(page(4, [entry(4), entry(3)]));
    expect(shown()).toEqual([5, 4, 3]);

    messages.next(upsert(6));
    expect(shown()).toEqual([6, 5, 4, 3]);
  });

  it('matches live events against the snapshot range and the filters; a preset range stays open at the end', () => {
    start({ sources: ['paid_search'] });
    pending().flush(page(1, [entry(1)]));
    messages.next(upsert(2, { call: call('late', { startedAt: '2026-10-30T05:00:00Z' }) })); // after `to`: the preset moved on
    messages.next(upsert(3, { call: call('organic', { channel: 'organic', campaignId: null, campaignName: null }) }));
    messages.next(upsert(4, { call: call('old', { startedAt: '2026-10-22T12:00:00Z' }) })); // before `from`
    expect(shown()).toEqual([2, 1]);
  });

  it('bounds live events by the end of a custom range', () => {
    start({ from: '2026-10-01', to: '2026-10-10' });
    const range = { from: '2026-10-01T04:00:00.000Z', to: '2026-10-11T04:00:00.000Z' };
    pending().flush(page(1, [entry(1)], 1, range));
    messages.next(upsert(2, { call: call('inside', { startedAt: '2026-10-10T20:00:00Z' }) }));
    messages.next(upsert(3, { call: call('after', { startedAt: '2026-10-11T05:00:00Z' }) }));
    expect(shown()).toEqual([2, 1]);
  });

  it('discards a stale snapshot from before a reload and cancels the request it overtook', () => {
    start();
    const first = pending();
    messages.next({ ...common(2), type: 'replay.reloaded' });
    expect(first.cancelled).toBe(true);

    // The refetch answers from the old epoch (a response computed before the reload): never painted.
    pending().flush(page(9, [entry(9)], 1));
    expect(latest().state).toBe('loading');
    expect(emitted.some((v) => v.state === 'loaded')).toBe(false);

    retry.next();
    pending().flush(page(2, [entry(2)], 2));
    expect(shown()).toEqual([2]);
  });

  it('clears the feed and refetches when the replay is reloaded', () => {
    start();
    pending().flush(page(4, [entry(4)]));
    messages.next({ ...common(2), type: 'replay.reloaded' });
    expect(latest().state).toBe('loading');
    messages.next(upsert(2, { epoch: 2 }));
    pending().flush(page(1, [entry(1)], 2));
    expect(shown()).toEqual([2, 1]);
  });

  it('clears and refetches on an epoch mismatch carried by any message', () => {
    start();
    pending().flush(page(4, [entry(4)]));
    messages.next({ ...common(2), type: 'clock.tick' });
    expect(latest().state).toBe('loading');
    pending().flush(page(1, [entry(1)], 2));
    expect(shown()).toEqual([1]);
  });

  it('refetches quietly on a snapshot resync, keeping entries on screen and losing no events', () => {
    start();
    pending().flush(page(4, [entry(4), entry(3)]));
    messages.next({ ...common(1), type: 'subscribed', resync: 'snapshot', replayState: 'replaying' });
    const req = pending();
    expect(shown()).toEqual([4, 3]);
    messages.next(upsert(9)); // lands while the resync request is in flight
    req.flush(page(8, [entry(8), entry(4)]));
    expect(shown()).toEqual([9, 8, 4]);
    expect(emitted.filter((v) => v.state === 'loading')).toHaveLength(1);
  });

  it('does not refetch on a replay resync: the missed events arrive on the socket', () => {
    start();
    pending().flush(page(4, [entry(4)]));
    messages.next({ ...common(1), type: 'subscribed', resync: 'replay', replayState: 'replaying' });
    messages.next(upsert(5));
    http.expectNone((r) => r.url === URL);
    expect(shown()).toEqual([5, 4]);
  });

  describe('filters follow the current state of a call (design §7.3)', () => {
    it('backfills the arrival of a call that a late outcome makes match, with a quiet refetch', () => {
      start({ outcomes: ['booked'] });
      pending().flush(page(4, [bookedEntry(4, 'c4')]));
      messages.next(resolved(5, 'c7')); // c7 arrived while pending, so its arrival entry was never shown
      expect(shown()).toEqual([5, 4]);
      const req = pending();
      expect(latest().state).toBe('loaded');
      req.flush(page(5, [bookedEntry(5, 'c7'), bookedEntry(4, 'c4'), bookedEntry(2, 'c7', 'new_call')]));
      expect(shown()).toEqual([5, 4, 2]);
      expect(emitted.filter((v) => v.state === 'loading')).toHaveLength(1);
    });

    it('backfills too when the late outcome landed while the snapshot was loading', () => {
      start({ outcomes: ['booked'] });
      const req = pending();
      messages.next(resolved(5, 'c7'));
      req.flush(page(4, [bookedEntry(4, 'c4')]));
      expect(shown()).toEqual([5, 4]);
      pending().flush(page(5, [bookedEntry(5, 'c7'), bookedEntry(4, 'c4'), bookedEntry(2, 'c7', 'new_call')]));
      expect(shown()).toEqual([5, 4, 2]);
    });

    it('does not refetch when the call matched while pending too (its arrival is older than the entries kept)', () => {
      start();
      pending().flush(page(4, [entry(4)]));
      messages.next(resolved(5, 'c1'));
      http.expectNone((r) => r.url === URL);
      expect(shown()).toEqual([5, 4]);
    });

    it('drops a call from an outcome=pending feed once its outcome arrives', () => {
      start({ outcomes: ['pending'] });
      pending().flush(page(4, [entry(4), entry(3)]));
      messages.next(resolved(5, 'c3'));
      expect(shown()).toEqual([4]);
      http.expectNone((r) => r.url === URL);
    });
  });

  it('shows an error when the snapshot fails, and retry$ loads it again', () => {
    start();
    pending().flush('boom', { status: 500, statusText: 'Server Error' });
    expect(latest().state).toBe('error');
    retry.next();
    expect(latest().state).toBe('loading');
    pending().flush(page(4, [entry(4)]));
    expect(shown()).toEqual([4]);
  });

  it('starts over with the new parameters when the query changes, and ignores an unchanged re-emission', () => {
    start();
    pending().flush(page(4, [entry(4)]));
    query.next({ ...baseQuery });
    http.expectNone((r) => r.url === URL);

    query.next({ ...baseQuery, q: 'north' });
    expect(latest().state).toBe('loading');
    const req = pending();
    expect(req.request.params.get('q')).toBe('north');
    req.flush(page(4, [entry(3)]));
    expect(shown()).toEqual([3]);
  });

  it('stops listening when the last subscriber leaves', () => {
    start();
    pending().flush(page(4, [entry(4)]));
    sub?.unsubscribe();
    expect(messages.observed).toBe(false);
  });
});
