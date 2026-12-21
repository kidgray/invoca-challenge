import { inject, Injectable } from '@angular/core';
import type { Envelope, MetaDto, OutcomesBySourceDto, ResponseMeta, VolumeDto } from '@contracts/api.js';
import type { ServerMessage } from '@contracts/messages.js';
import {
  auditTime, BehaviorSubject, catchError, combineLatest, defer, distinctUntilChanged, filter, map, merge, Observable, of, scan,
  share, shareReplay, skip, startWith, Subject, switchMap, tap, withLatestFrom,
} from 'rxjs';
import { ApiService } from './api.service';
import { DashboardQueryService } from './dashboard-query.service';
import type { DashboardQuery } from './dashboard-query';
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
  // Emission latency is recorded here, once per message, whichever data streams happen to be subscribed.
  private readonly liveMessages$ = this.live.messages$.pipe(
    tap((m) => {
      if (m.type === 'call.upserted') this.latency.recordEmitted(m.replayEpoch, m.seq, m.emittedAt);
    }),
    share(),
  );

  /** Live triggers push here; a refresh reloads quietly, keeping the last value on screen. */
  readonly refresh$ = new Subject<void>();
  readonly retry$: Observable<void> = this.retrySubject.asObservable();

  // A snapshot resync means events were missed, so meta is reloaded quietly as well (design §6.3).
  readonly meta$: Observable<Loadable<Envelope<MetaDto>>> = merge(
    this.retry$.pipe(startWith(undefined), map(() => false)),
    this.liveMessages$.pipe(filter(isSnapshotResync), map(() => true)),
  ).pipe(
    switchMap((quiet) => (quiet ? load(this.api.meta()).pipe(skip(1)) : load(this.api.meta()))),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  // Any URL change re-emits the query, so equal queries are dropped before fetching.
  private readonly distinctQuery$ = this.queries.query$.pipe(
    distinctUntilChanged((a, b) => JSON.stringify(a) === JSON.stringify(b)),
  );

  readonly interval$ = new BehaviorSubject<'hour' | 'day'>('day');

  // First load, query changes and retries show loading; a refresh reloads the current query quietly.
  // The live messages are part of this stream, so they are listened to only while the table is on screen.
  readonly outcomes$: Observable<Loadable<Envelope<OutcomesBySourceDto>>> = this.liveLoader(
    (query) => this.api.outcomesBySource(toApiParams(query)),
    [],
  );

  // Same loading rules as outcomes$; switching the interval is a loud load of its own.
  readonly volume$: Observable<Loadable<Envelope<VolumeDto>>> = this.liveLoader(
    (query) => this.api.volume(toApiParams(query), this.interval$.value),
    [this.interval$],
  );

  /**
   * The replay clock for the status line (design §3.4): the latest of the loaded response meta and the socket's
   * common fields, so it still moves when the first response fails and survives a `replay.finished` that
   * arrives while that response is in flight.
   */
  readonly replayMeta$: Observable<ResponseMeta | null> = merge(
    this.outcomes$.pipe(
      filter((v) => v.state === 'loaded'),
      map((v) => ({ meta: v.value.meta })),
    ),
    this.liveMessages$.pipe(map((message) => ({ message }))),
  ).pipe(
    scan((prev: ResponseMeta | null, ev): ResponseMeta | null => ('meta' in ev ? fromResponse(prev, ev.meta) : fromMessage(prev, ev.message)), null),
    startWith(null),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  retry(): void {
    this.retrySubject.next();
  }

  private liveLoader<T>(
    fetch: (query: DashboardQuery) => Observable<Envelope<T>>,
    loudTriggers: Observable<unknown>[],
  ): Observable<Loadable<Envelope<T>>> {
    return defer(() => {
      // Review Focus 3. Epochs are boot seconds plus one per reload, so a restart can lower them: no ordering is
      // assumed. A response is current when it carries the epoch of the latest socket message (any, before the first).
      let socketEpoch: number | null = null;
      let acceptedEpoch: number | null = null;
      const droppedResponse$ = new Subject<void>();
      const liveRefresh$ = merge(
        this.liveMessages$.pipe(
          tap((m) => {
            socketEpoch = m.replayEpoch;
          }),
          filter(
            (m) => m.type === 'call.upserted' || m.type === 'replay.reloaded' || isSnapshotResync(m)
              || (acceptedEpoch !== null && m.replayEpoch !== acceptedEpoch),
          ),
        ),
        // A response dropped as stale would otherwise leave a loud load at `loading`.
        droppedResponse$,
      ).pipe(auditTime(REFRESH_AUDIT_MS));
      return merge(
        combineLatest([this.distinctQuery$, this.retry$.pipe(startWith(undefined)), ...loudTriggers]).pipe(
          map(([query]) => ({ query, quiet: false })),
        ),
        merge(this.refresh$, liveRefresh$).pipe(
          withLatestFrom(this.distinctQuery$),
          map(([, query]) => ({ query, quiet: true })),
        ),
      ).pipe(
        switchMap(({ query, quiet }) => {
          const result$ = load(fetch(query));
          return quiet ? result$.pipe(skip(1)) : result$;
        }),
        filter((v) => {
          if (v.state !== 'loaded') return true;
          const epoch = v.value.meta.replayEpoch;
          if (socketEpoch !== null && epoch !== socketEpoch) {
            droppedResponse$.next();
            return false;
          }
          acceptedEpoch = epoch;
          return true;
        }),
      );
    }).pipe(shareReplay({ bufferSize: 1, refCount: true }));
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

function isSnapshotResync(m: ServerMessage): boolean {
  return m.type === 'subscribed' && m.resync === 'snapshot';
}

// A response can be older than what the socket already said (it was computed earlier): within one epoch the
// newer clock and replay state win, so a `replay.finished` seen first is not undone.
function fromResponse(prev: ResponseMeta | null, meta: ResponseMeta): ResponseMeta {
  if (prev === null || prev.replayEpoch !== meta.replayEpoch || prev.asOf < meta.asOf) return meta;
  return { ...meta, asOf: prev.asOf, dataNow: prev.dataNow, replayState: prev.replayState };
}

function fromMessage(prev: ResponseMeta | null, m: ServerMessage): ResponseMeta {
  const replayState = m.type === 'replay.finished' ? 'finished' : m.type === 'subscribed' && prev ? prev.replayState : 'replaying';
  if (prev === null || prev.replayEpoch !== m.replayEpoch) {
    // Built from the message alone: seq and provisionalFrom are not carried by the socket and the status line does not use them.
    return { asOf: m.asOf, dataNow: m.dataNow, replayEpoch: m.replayEpoch, seq: 0, provisionalFrom: '', replayState };
  }
  if (m.asOf < prev.asOf) return prev;
  return { ...prev, asOf: m.asOf, dataNow: m.dataNow, replayState };
}
