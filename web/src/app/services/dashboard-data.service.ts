import { inject, Injectable } from '@angular/core';
import type { Envelope, MetaDto, OutcomesBySourceDto, ResponseMeta } from '@contracts/api.js';
import type { ServerMessage } from '@contracts/messages.js';
import {
  auditTime, catchError, combineLatest, defer, distinctUntilChanged, filter, map, merge, Observable, of, scan,
  shareReplay, skip, startWith, Subject, switchMap, tap, withLatestFrom,
} from 'rxjs';
import { ApiService } from './api.service';
import { DashboardQueryService } from './dashboard-query.service';
import { toApiParams } from './dashboard-query';
import { LatencyRecorder } from './latency-recorder.service';
import { LiveStreamService } from './live-stream.service';

// design §9.1 / the plan's real-time timings: a burst of changes becomes one refetch.
const REFRESH_AUDIT_MS = 250;

export type Loadable<T> = { state: 'loading' } | { state: 'error' } | { state: 'loaded'; value: T };

// Fetches the data behind the dashboard widgets (design §2.1).
@Injectable({ providedIn: 'root' })
export class DashboardDataService {
  private readonly api = inject(ApiService);
  private readonly queries = inject(DashboardQueryService);
  private readonly live = inject(LiveStreamService);
  private readonly latency = inject(LatencyRecorder);
  private readonly retrySubject = new Subject<void>();

  /** Live triggers push here; a refresh reloads quietly, keeping the last value on screen. */
  readonly refresh$ = new Subject<void>();
  readonly retry$: Observable<void> = this.retrySubject.asObservable();

  readonly meta$: Observable<Loadable<Envelope<MetaDto>>> = this.retry$.pipe(
    startWith(undefined),
    switchMap(() => load(this.api.meta())),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  // Any URL change re-emits the query, so equal queries are dropped before fetching.
  private readonly distinctQuery$ = this.queries.query$.pipe(
    distinctUntilChanged((a, b) => JSON.stringify(a) === JSON.stringify(b)),
  );

  // First load, query changes and retries show loading; a refresh reloads the current query quietly.
  // The live messages are part of this stream, so they are listened to only while the table is on screen.
  readonly outcomes$: Observable<Loadable<Envelope<OutcomesBySourceDto>>> = defer(() => {
    // Review Focus 3: the newest epoch seen from the socket or a response. A response computed before a reload is older.
    let newestEpoch = -1;
    const liveRefresh$ = this.live.messages$.pipe(
      tap((m) => {
        newestEpoch = Math.max(newestEpoch, m.replayEpoch);
        if (m.type === 'call.upserted') this.latency.recordEmitted(m.seq, m.emittedAt);
      }),
      filter((m) => m.type === 'call.upserted' || m.type === 'replay.reloaded'),
      auditTime(REFRESH_AUDIT_MS),
    );
    return merge(
      combineLatest([this.distinctQuery$, this.retry$.pipe(startWith(undefined))]).pipe(
        map(([query]) => ({ query, quiet: false })),
      ),
      merge(this.refresh$, liveRefresh$).pipe(
        withLatestFrom(this.distinctQuery$),
        map(([, query]) => ({ query, quiet: true })),
      ),
    ).pipe(
      switchMap(({ query, quiet }) => {
        const result$ = load(this.api.outcomesBySource(toApiParams(query)));
        return quiet ? result$.pipe(skip(1)) : result$;
      }),
      filter((v) => {
        if (v.state !== 'loaded') return true;
        const epoch = v.value.meta.replayEpoch;
        if (epoch < newestEpoch) return false;
        newestEpoch = epoch;
        return true;
      }),
    );
  }).pipe(shareReplay({ bufferSize: 1, refCount: true }));

  /**
   * The replay clock for the status line: the latest of the loaded response meta and the socket's common
   * fields (design §3.4). Messages before the first response are skipped, as there is nothing to update yet.
   */
  readonly replayMeta$: Observable<ResponseMeta | null> = merge(
    this.outcomes$.pipe(
      filter((v) => v.state === 'loaded'),
      map((v) => ({ meta: v.value.meta })),
    ),
    this.live.messages$.pipe(map((message) => ({ message }))),
  ).pipe(
    scan((prev: ResponseMeta | null, ev): ResponseMeta | null => ('meta' in ev ? fromResponse(prev, ev.meta) : fromMessage(prev, ev.message)), null),
    startWith(null),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  retry(): void {
    this.retrySubject.next();
  }
}

function load<T>(source$: Observable<T>): Observable<Loadable<T>> {
  return source$.pipe(
    map((value): Loadable<T> => ({ state: 'loaded', value })),
    // A failed quiet refresh also shows the error state: with the API down, stale data must not look current.
    catchError(() => of<Loadable<T>>({ state: 'error' })),
    startWith<Loadable<T>>({ state: 'loading' }),
  );
}

function fromResponse(prev: ResponseMeta | null, meta: ResponseMeta): ResponseMeta {
  if (prev === null || meta.replayEpoch > prev.replayEpoch) return meta;
  if (meta.replayEpoch < prev.replayEpoch || meta.asOf < prev.asOf) return prev;
  return meta;
}

function fromMessage(prev: ResponseMeta | null, m: ServerMessage): ResponseMeta | null {
  if (prev === null || m.replayEpoch < prev.replayEpoch) return prev;
  if (m.replayEpoch === prev.replayEpoch && m.asOf < prev.asOf) return prev;
  const replayState = m.type === 'replay.finished' ? 'finished' : m.type === 'subscribed' ? prev.replayState : 'replaying';
  return { ...prev, asOf: m.asOf, dataNow: m.dataNow, replayEpoch: m.replayEpoch, replayState };
}
