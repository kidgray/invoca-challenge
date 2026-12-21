import { DOCUMENT, inject, Injectable, InjectionToken } from '@angular/core';
import type { ClientMessage, ServerMessage } from '@contracts/messages.js';
import {
  BehaviorSubject, concat, defer, distinctUntilChanged, EMPTY, filter, finalize, fromEvent, ignoreElements, map, merge, mergeMap,
  Observable, of, retry, share, startWith, Subject, switchMap, tap, throwError, timer,
} from 'rxjs';
import { webSocket, type WebSocketSubject, type WebSocketSubjectConfig } from 'rxjs/webSocket';

export type ConnectionStatus = 'live' | 'reconnecting' | 'offline';

export const WEBSOCKET_FACTORY = new InjectionToken<(cfg: WebSocketSubjectConfig<unknown>) => WebSocketSubject<unknown>>(
  'ws factory',
  { providedIn: 'root', factory: () => (cfg) => webSocket<unknown>(cfg) },
);

/** Source of the reconnect jitter, a number in [0, 1); tests pin it. */
export const BACKOFF_RANDOM = new InjectionToken<() => number>('backoff random', {
  providedIn: 'root',
  factory: () => Math.random,
});

// design §6.3: the liveness window and the reconnect backoff.
const LIVENESS_MS = 10_000;
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;
const JITTER_MS = 250;
const OFFLINE_AFTER_FAILED_ATTEMPTS = 3;

/** One shared WebSocket to /api/v1/ws: subscribe/resync handshake, liveness and reconnect (design §6.2–6.3). */
@Injectable({ providedIn: 'root' })
export class LiveStreamService {
  private readonly factory = inject(WEBSOCKET_FACTORY);
  private readonly random = inject(BACKOFF_RANDOM);
  private readonly document = inject(DOCUMENT);
  private readonly url = socketUrl(this.document.location);
  private readonly statusSubject = new BehaviorSubject<ConnectionStatus>('reconnecting');

  readonly status$: Observable<ConnectionStatus> = this.statusSubject.pipe(distinctUntilChanged());

  /** Sent in `subscribe` on every (re)connect so the server can replay what was missed. */
  lastEpoch: number | null = null;
  lastSeq: number | null = null;

  /** Whether the current connection has delivered a message: a drop after that is not a failed attempt. */
  private heardFromServer = false;
  /** Consecutive connection attempts that ended without delivering a single message. */
  private failedAttempts = 0;

  readonly messages$: Observable<ServerMessage> = merge(
    // The browser's own verdict is faster than three failed attempts: offline shows at once, even over a socket that
    // hasn't noticed yet (the 10 s liveness check would catch up later).
    this.windowEvent('offline').pipe(
      tap(() => this.statusSubject.next('offline')),
      ignoreElements(),
    ),
    // Coming back online restarts the connection from scratch, so the backoff counter is reset too. A live
    // connection is left alone.
    this.windowEvent('online').pipe(
      filter(() => this.statusSubject.value !== 'live'),
      startWith(undefined),
      switchMap(() =>
        this.connection().pipe(
          tap((m) => this.track(m)),
          // resetOnSuccess: any message proves the connection works, so the next failure starts again at 1 s.
          retry({ delay: (_err, failures) => this.backoff(failures), resetOnSuccess: true }),
        ),
      ),
    ),
  ).pipe(
    finalize(() => this.statusSubject.next('reconnecting')),
    // A filter change unsubscribes and resubscribes in the same turn; the grace keeps the socket open across it.
    share({ resetOnRefCountZero: () => timer(0) }),
  );

  private windowEvent(name: 'online' | 'offline'): Observable<Event> {
    const win = this.document.defaultView;
    return win ? fromEvent(win, name) : EMPTY;
  }

  // A fresh socket per attempt, so retry() really reconnects.
  private connection(): Observable<ServerMessage> {
    return defer(() => {
      this.heardFromServer = false;
      // design §6.3 liveness: silence is watched from open until `subscribed` (the hub answers at once),
      // then while the replay runs. Whether it runs is unknown until this connection sees a tick: the
      // replay may have finished before we connected, and then the silence is expected.
      let subscribed = false;
      let replaying = false;
      const opened$ = new Subject<null>(); // null marks the socket opening
      const socket = this.factory({
        url: this.url,
        openObserver: {
          next: () => {
            socket.next(this.subscribeMessage());
            opened$.next(null);
          },
        },
      });
      // A clean close completes the subject; turn it into an error so retry() reconnects.
      const messages$ = concat(socket, throwError(() => new Error('socket closed'))).pipe(map((data) => data as ServerMessage));
      return merge(opened$, messages$).pipe(
        switchMap((m) => {
          if (m?.type === 'subscribed') subscribed = true;
          if (m?.type === 'clock.tick' || m?.type === 'replay.reloaded') replaying = true;
          if (m?.type === 'replay.finished') replaying = false;
          const out$ = m === null ? EMPTY : of(m);
          if (subscribed && !replaying) return out$;
          // Each signal restarts the 10 s window; switchMap cancels the previous one.
          const silence$ = timer(LIVENESS_MS).pipe(mergeMap(() => throwError(() => new Error('no message for 10 s'))));
          return concat(out$, silence$);
        }),
      );
    });
  }

  private subscribeMessage(): ClientMessage {
    return { type: 'subscribe', v: 1, replayEpoch: this.lastEpoch, lastSeq: this.lastSeq };
  }

  private track(m: ServerMessage): void {
    this.heardFromServer = true;
    this.failedAttempts = 0;
    if (m.replayEpoch !== this.lastEpoch) this.lastSeq = null; // seqs from another epoch mean nothing now
    this.lastEpoch = m.replayEpoch;
    if (m.type === 'call.upserted') this.lastSeq = m.seq;
    if (m.type === 'subscribed') this.statusSubject.next('live');
  }

  private backoff(failures: number): Observable<number> {
    if (!this.heardFromServer) this.failedAttempts += 1;
    const offline = navigator.onLine === false || this.failedAttempts >= OFFLINE_AFTER_FAILED_ATTEMPTS;
    this.statusSubject.next(offline ? 'offline' : 'reconnecting');
    const base = Math.min(BACKOFF_BASE_MS * 2 ** (failures - 1), BACKOFF_MAX_MS);
    return timer(base + Math.round(this.random() * JITTER_MS));
  }
}

function socketUrl(location: Location): string {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/v1/ws`;
}
