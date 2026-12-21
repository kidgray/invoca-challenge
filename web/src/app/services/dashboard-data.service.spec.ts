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
    });

    it('records the emission of each call in the latency recorder', () => {
      flush();
      const recorder = TestBed.inject(LatencyRecorder);
      const spy = vi.spyOn(recorder, 'recordEmitted');
      messages.next(upsert(7));
      expect(spy).toHaveBeenCalledWith(7, expect.any(String));
    });
  });

  describe('replayMeta$', () => {
    let seen: (ResponseMeta | null)[];
    beforeEach(() => {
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
  });
});
