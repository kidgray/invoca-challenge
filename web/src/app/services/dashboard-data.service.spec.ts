import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { ResponseMeta } from '@contracts/api.js';
import type { ServerMessage } from '@contracts/messages.js';
import { Subject } from 'rxjs';
import { DashboardDataService, Loadable } from './dashboard-data.service';
import { LatencyRecorder } from './latency-recorder.service';
import { LiveStreamService } from './live-stream.service';

const URL = '/api/v1/metrics/outcomes-by-source';

describe('DashboardDataService', () => {
  let service: DashboardDataService;
  let http: HttpTestingController;
  let emitted: Loadable<unknown>[];
  let messages: Subject<ServerMessage>;

  beforeEach(() => {
    messages = new Subject<ServerMessage>();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: LiveStreamService, useValue: { messages$: messages.asObservable() } },
      ],
    });
    service = TestBed.inject(DashboardDataService);
    http = TestBed.inject(HttpTestingController);
    emitted = [];
    service.outcomes$.subscribe((v) => emitted.push(v));
  });

  afterEach(() => {
    vi.useRealTimers();
    http.verify();
  });

  const common = (epoch: number, asOf = '2026-10-29T15:10:00.000Z', dataNow = asOf) =>
    ({ v: 1, replayEpoch: epoch, emittedAt: new Date().toISOString(), asOf, dataNow }) as const;
  const upsert = (seq: number, epoch = 1): ServerMessage =>
    ({ ...common(epoch), type: 'call.upserted', seq, change: 'created', call: { callId: `c${seq}` } as never });
  const meta = (epoch: number, over: Partial<ResponseMeta> = {}): ResponseMeta => ({
    asOf: '2026-10-29T15:10:00.000Z', dataNow: '2026-10-29T15:10:00.000Z', replayEpoch: epoch, seq: 1,
    provisionalFrom: '2026-10-26T15:10:00.000Z', replayState: 'replaying', ...over,
  });

  const flush = (body: object = { meta: meta(1), data: { totals: {} } }) =>
    http.expectOne((r) => r.url === URL).flush(body);

  it('emits loading, then loaded', () => {
    expect(emitted.map((e) => e.state)).toEqual(['loading']);
    flush();
    expect(emitted.map((e) => e.state)).toEqual(['loading', 'loaded']);
  });

  it('maps an HTTP error to error and retry() reloads', () => {
    http.expectOne((r) => r.url === URL).flush('boom', { status: 500, statusText: 'Server Error' });
    expect(emitted.at(-1)?.state).toBe('error');
    service.retry();
    expect(emitted.at(-1)?.state).toBe('loading');
    flush();
    expect(emitted.at(-1)?.state).toBe('loaded');
  });

  it('keeps the last value on a refresh without emitting loading', () => {
    flush();
    const before = emitted.length;
    service.refresh$.next();
    expect(emitted.length).toBe(before);
    flush();
    expect(emitted.length).toBe(before + 1);
    expect(emitted.slice(before).map((e) => e.state)).toEqual(['loaded']);
  });

  it('does not refetch when the query is re-emitted unchanged', async () => {
    flush();
    await TestBed.inject(Router).navigate([], { queryParams: { unrelated: '1' } });
    http.expectNone((r) => r.url === URL);
  });

  it('emits loading then loaded with a new request when the query changes', async () => {
    flush();
    const before = emitted.length;
    await TestBed.inject(Router).navigate([], { queryParams: { q: 'abc' } });
    expect(emitted.slice(before).map((e) => e.state)).toEqual(['loading']);
    http.expectOne((r) => r.url === URL && r.params.get('q') === 'abc').flush({ meta: meta(1), data: {} });
    expect(emitted.slice(before).map((e) => e.state)).toEqual(['loading', 'loaded']);
  });

  it('shows error, never loading, when a quiet refresh fails', () => {
    flush();
    const before = emitted.length;
    service.refresh$.next();
    http.expectOne((r) => r.url === URL).flush('boom', { status: 500, statusText: 'Server Error' });
    expect(emitted.slice(before).map((e) => e.state)).toEqual(['error']);
  });

  it('fetches meta once and refetches it on retry', () => {
    const states: string[] = [];
    const sub = service.meta$.subscribe((v) => states.push(v.state));
    service.meta$.subscribe();
    flush();
    http.expectOne('/api/v1/meta').flush({ data: {} });
    expect(states).toEqual(['loading', 'loaded']);
    service.retry();
    http.expectOne((r) => r.url === URL).flush({ meta: meta(1), data: {} });
    http.expectOne('/api/v1/meta').flush({ data: {} });
    sub.unsubscribe();
  });

  describe('live refresh', () => {
    const outcomeRequests = () => http.match((r) => r.url === URL);

    it('three call.upserted within 250 ms cause exactly one refetch', () => {
      vi.useFakeTimers();
      flush();
      messages.next(upsert(1));
      vi.advanceTimersByTime(100);
      messages.next(upsert(2));
      vi.advanceTimersByTime(100);
      messages.next(upsert(3));
      expect(outcomeRequests()).toHaveLength(0);
      vi.advanceTimersByTime(300);
      const requests = outcomeRequests();
      expect(requests).toHaveLength(1);
      requests[0]!.flush({ meta: meta(1), data: {} });
      vi.advanceTimersByTime(1000);
      expect(outcomeRequests()).toHaveLength(0);
    });

    it('replay.reloaded also refreshes, but a clock.tick does not', () => {
      vi.useFakeTimers();
      flush();
      messages.next({ ...common(1), type: 'clock.tick' });
      vi.advanceTimersByTime(500);
      expect(outcomeRequests()).toHaveLength(0);
      messages.next({ ...common(2), type: 'replay.reloaded' });
      vi.advanceTimersByTime(300);
      expect(outcomeRequests()).toHaveLength(1);
    });

    it('never repaints with a response from an older epoch', () => {
      vi.useFakeTimers();
      flush({ meta: meta(1), data: { tag: 'epoch1' } });
      messages.next(upsert(1, 1));
      vi.advanceTimersByTime(300);
      const stale = outcomeRequests()[0]!; // in flight while the reload happens
      messages.next({ ...common(2), type: 'replay.reloaded' });
      vi.advanceTimersByTime(300);
      const fresh = outcomeRequests()[0]!; // switchMap cancelled the first, so this is the newer request
      expect(stale.cancelled).toBe(true);
      fresh.flush({ meta: meta(2), data: { tag: 'epoch2' } });
      const shown = () => (emitted.at(-1) as { value: { data: { tag: string } } }).value.data.tag;
      expect(shown()).toBe('epoch2');
      // A late response that was not cancelled (e.g. a loud load) with the old epoch is dropped.
      service.refresh$.next();
      const again = outcomeRequests()[0]!;
      again.flush({ meta: meta(1), data: { tag: 'epoch1-late' } });
      expect(shown()).toBe('epoch2');
      // The drop asks for a fresh answer instead of leaving the screen on a guess.
      vi.advanceTimersByTime(300);
      outcomeRequests()[0]!.flush({ meta: meta(2), data: { tag: 'epoch2-again' } });
      expect(shown()).toBe('epoch2-again');
    });

    it('ends loaded, not loading, when a loud load is dropped because a higher-epoch message arrived mid-flight', () => {
      vi.useFakeTimers();
      const first = outcomeRequests()[0]!;
      messages.next({ ...common(2), type: 'clock.tick' });
      first.flush({ meta: meta(1), data: { tag: 'old' } });
      expect(emitted.map((e) => e.state)).toEqual(['loading']);
      vi.advanceTimersByTime(300);
      outcomeRequests()[0]!.flush({ meta: meta(2), data: { tag: 'new' } });
      expect(emitted.map((e) => e.state)).toEqual(['loading', 'loaded']);
    });

    it('accepts responses and updates replayMeta$ after a restart with a lower epoch', () => {
      vi.useFakeTimers();
      const metas: (ResponseMeta | null)[] = [];
      service.replayMeta$.subscribe((m) => metas.push(m));
      flush({ meta: meta(500), data: { tag: 'before' } });
      messages.next({ ...common(3, '2026-10-29T12:00:10.000Z'), type: 'clock.tick' });
      vi.advanceTimersByTime(300);
      outcomeRequests()[0]!.flush({ meta: meta(3, { asOf: '2026-10-29T12:00:10.000Z', dataNow: '2026-10-29T12:00:10.000Z' }), data: { tag: 'after' } });
      expect((emitted.at(-1) as { value: { data: { tag: string } } }).value.data.tag).toBe('after');
      expect(metas.at(-1)).toMatchObject({ replayEpoch: 3, asOf: '2026-10-29T12:00:10.000Z' });
    });

    it('refetches quietly on a snapshot resync, but not on a replay resync', () => {
      vi.useFakeTimers();
      flush();
      messages.next({ ...common(1), type: 'subscribed', resync: 'replay' });
      vi.advanceTimersByTime(300);
      expect(outcomeRequests()).toHaveLength(0);
      messages.next({ ...common(1), type: 'subscribed', resync: 'snapshot' });
      vi.advanceTimersByTime(300);
      const requests = outcomeRequests();
      expect(requests).toHaveLength(1);
      const before = emitted.length;
      requests[0]!.flush({ meta: meta(1), data: {} });
      expect(emitted.slice(before).map((e) => e.state)).toEqual(['loaded']);
    });

    it('reloads meta on a snapshot resync', () => {
      flush();
      service.meta$.subscribe();
      http.expectOne('/api/v1/meta').flush({ data: {} });
      messages.next({ ...common(1), type: 'subscribed', resync: 'snapshot' });
      http.expectOne('/api/v1/meta').flush({ data: {} });
    });

    it('records the emission of each call in the latency recorder', () => {
      flush();
      const recorder = TestBed.inject(LatencyRecorder);
      const spy = vi.spyOn(recorder, 'recordEmitted');
      messages.next(upsert(7));
      expect(spy).toHaveBeenCalledWith(1, 7, expect.any(String));
    });
  });

  describe('volume$', () => {
    const VOLUME = '/api/v1/metrics/volume';
    const volumeRequests = () => http.match((r) => r.url === VOLUME);
    let volumeEmitted: Loadable<unknown>[];
    beforeEach(() => {
      volumeEmitted = [];
      service.volume$.subscribe((v) => volumeEmitted.push(v));
    });
    const flushVolume = (epoch = 1, interval = 'day') =>
      http.expectOne((r) => r.url === VOLUME && r.params.get('interval') === interval).flush({ meta: meta(epoch), data: { interval, buckets: [] } });

    it('loads with the daily interval by default', () => {
      flushVolume();
      flush();
      expect(volumeEmitted.map((e) => e.state)).toEqual(['loading', 'loaded']);
    });

    it('switching the interval is a loud load with the new interval', () => {
      flushVolume();
      flush();
      service.interval$.next('hour');
      expect(volumeEmitted.at(-1)?.state).toBe('loading');
      flushVolume(1, 'hour');
      expect(volumeEmitted.at(-1)?.state).toBe('loaded');
    });

    it('a quiet refresh keeps the current interval and does not emit loading', () => {
      vi.useFakeTimers();
      flushVolume();
      service.interval$.next('hour');
      flushVolume(1, 'hour');
      flush();
      const before = volumeEmitted.length;
      messages.next(upsert(1));
      vi.advanceTimersByTime(300);
      http.expectOne((r) => r.url === VOLUME && r.params.get('interval') === 'hour').flush({ meta: meta(1), data: { interval: 'hour', buckets: [] } });
      http.match((r) => r.url === URL).forEach((r) => r.flush({ meta: meta(1), data: {} }));
      expect(volumeEmitted.slice(before).map((e) => e.state)).toEqual(['loaded']);
    });

    it('one socket message is recorded once, not once per stream', () => {
      vi.useFakeTimers();
      flushVolume();
      flush();
      const spy = vi.spyOn(TestBed.inject(LatencyRecorder), 'recordEmitted');
      messages.next(upsert(3));
      expect(spy).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(300);
      volumeRequests().forEach((r) => r.flush({ meta: meta(1), data: { buckets: [] } }));
      http.match((r) => r.url === URL).forEach((r) => r.flush({ meta: meta(1), data: {} }));
    });

    it('drops a response from an older epoch and refetches', () => {
      vi.useFakeTimers();
      flushVolume();
      flush();
      messages.next({ ...common(2), type: 'clock.tick' });
      vi.advanceTimersByTime(300);
      const requests = volumeRequests();
      expect(requests).toHaveLength(1);
      const before = volumeEmitted.length;
      requests[0]!.flush({ meta: meta(1), data: { tag: 'old' } });
      expect(volumeEmitted.length).toBe(before);
      vi.advanceTimersByTime(300);
      volumeRequests()[0]!.flush({ meta: meta(2), data: { tag: 'new' } });
      expect(volumeEmitted.length).toBe(before + 1);
      http.match((r) => r.url === URL).forEach((r) => r.flush({ meta: meta(2), data: {} }));
    });
  });

  describe('replayMeta$', () => {
    let seen: (ResponseMeta | null)[];
    beforeEach(() => {
      vi.useFakeTimers(); // epoch-changing messages schedule a refetch that these tests never wait for
      seen = [];
      service.replayMeta$.subscribe((m) => seen.push(m));
      flush({ meta: meta(1, { seq: 5 }), data: {} });
    });

    it('starts empty and takes the loaded response meta', () => {
      expect(seen[0]).toBeNull();
      expect(seen.at(-1)).toMatchObject({ replayEpoch: 1, seq: 5, replayState: 'replaying' });
    });

    it('follows the clock from messages and keeps the other fields', () => {
      messages.next({ ...common(1, '2026-10-29T15:12:00.000Z', '2026-10-29T15:12:00.000Z'), type: 'clock.tick' });
      expect(seen.at(-1)).toMatchObject({ asOf: '2026-10-29T15:12:00.000Z', seq: 5, replayState: 'replaying' });
    });

    it('is finished after replay.finished and replaying again after a reload', () => {
      messages.next({ ...common(1, '2026-11-01T13:33:15.000Z', '2026-10-30T02:22:51.000Z'), type: 'replay.finished' });
      expect(seen.at(-1)).toMatchObject({ replayState: 'finished', dataNow: '2026-10-30T02:22:51.000Z' });
      messages.next({ ...common(2), type: 'replay.reloaded' });
      expect(seen.at(-1)).toMatchObject({ replayState: 'replaying', replayEpoch: 2 });
    });

    it('shows the clock from the socket when the first load fails', () => {
      vi.useFakeTimers();
      const seen2: (ResponseMeta | null)[] = [];
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
          { provide: LiveStreamService, useValue: { messages$: messages.asObservable() } },
        ],
      });
      const svc = TestBed.inject(DashboardDataService);
      const h = TestBed.inject(HttpTestingController);
      svc.replayMeta$.subscribe((m) => seen2.push(m));
      h.expectOne((r) => r.url === URL).flush('boom', { status: 500, statusText: 'Server Error' });
      messages.next({ ...common(1, '2026-10-29T15:12:00.000Z'), type: 'clock.tick' });
      expect(seen2.at(-1)).toMatchObject({ asOf: '2026-10-29T15:12:00.000Z', replayState: 'replaying' });
    });

    it('keeps a replay.finished that arrived before the first response', () => {
      vi.useFakeTimers();
      const seen2: (ResponseMeta | null)[] = [];
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
          { provide: LiveStreamService, useValue: { messages$: messages.asObservable() } },
        ],
      });
      const svc = TestBed.inject(DashboardDataService);
      const h = TestBed.inject(HttpTestingController);
      svc.replayMeta$.subscribe((m) => seen2.push(m));
      const pending = h.expectOne((r) => r.url === URL);
      messages.next({ ...common(1, '2026-11-01T13:33:15.000Z', '2026-10-30T02:22:51.000Z'), type: 'replay.finished' });
      pending.flush({ meta: meta(1, { asOf: '2026-10-30T02:00:00.000Z', dataNow: '2026-10-30T02:00:00.000Z', seq: 9 }), data: {} });
      expect(seen2.at(-1)).toMatchObject({ replayState: 'finished', seq: 9, dataNow: '2026-10-30T02:22:51.000Z' });
    });
  });
});

describe('DashboardDataService latency recording', () => {
  it('records emission latency even when only volume$ is subscribed', () => {
    const messages = new Subject<ServerMessage>();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: LiveStreamService, useValue: { messages$: messages.asObservable() } },
      ],
    });
    const svc = TestBed.inject(DashboardDataService);
    const http = TestBed.inject(HttpTestingController);
    const spy = vi.spyOn(TestBed.inject(LatencyRecorder), 'recordEmitted');
    svc.volume$.subscribe();
    messages.next({
      v: 1, replayEpoch: 1, emittedAt: new Date().toISOString(), asOf: '2026-10-29T15:10:00.000Z', dataNow: '2026-10-29T15:10:00.000Z',
      type: 'call.upserted', seq: 9, change: 'created', call: { callId: 'c9' } as never,
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(1, 9, expect.any(String));
    http.match(() => true).forEach((r) => r.flush({ meta: { replayEpoch: 1 }, data: { buckets: [] } }));
  });
});
