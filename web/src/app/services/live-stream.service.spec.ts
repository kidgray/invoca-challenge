import { TestBed } from '@angular/core/testing';
import type { ServerMessage } from '@contracts/messages.js';
import { Observable, Subject, Subscription } from 'rxjs';
import type { WebSocketSubject, WebSocketSubjectConfig } from 'rxjs/webSocket';
import { BACKOFF_RANDOM, type ConnectionStatus, LiveStreamService, WEBSOCKET_FACTORY } from './live-stream.service';

// A stand-in for one WebSocketSubject: the test plays the server through `server` and opens it with `open()`.
interface FakeSocket {
  cfg: WebSocketSubjectConfig<unknown>;
  sent: unknown[];
  server: Subject<unknown>;
  connected: boolean;
  open(): void;
}

function fakeFactory(sockets: FakeSocket[]) {
  return (cfg: WebSocketSubjectConfig<unknown>): WebSocketSubject<unknown> => {
    const fake: FakeSocket = {
      cfg, sent: [], server: new Subject<unknown>(), connected: false,
      open: () => cfg.openObserver?.next(new Event('open')),
    };
    const socket = Object.assign(
      new Observable<unknown>((subscriber) => {
        fake.connected = true;
        const sub = fake.server.subscribe(subscriber);
        return () => {
          fake.connected = false;
          sub.unsubscribe();
        };
      }),
      { next: (m: unknown) => fake.sent.push(m) },
    );
    sockets.push(fake);
    return socket as unknown as WebSocketSubject<unknown>;
  };
}

const common = (epoch: number) =>
  ({ v: 1, replayEpoch: epoch, emittedAt: '2026-12-20T00:00:00.000Z', asOf: '2026-10-29T15:10:00.000Z', dataNow: '2026-10-29T15:10:00.000Z' }) as const;
const subscribed = (epoch = 1, resync: 'replay' | 'snapshot' = 'snapshot'): ServerMessage => ({ ...common(epoch), type: 'subscribed', resync, replayState: 'replaying' });
const tick = (epoch = 1): ServerMessage => ({ ...common(epoch), type: 'clock.tick' });
const finished = (epoch = 1): ServerMessage => ({ ...common(epoch), type: 'replay.finished' });
const reloaded = (epoch: number): ServerMessage => ({ ...common(epoch), type: 'replay.reloaded' });
const upsert = (seq: number, epoch = 1): ServerMessage => ({
  ...common(epoch), type: 'call.upserted', seq, change: 'created', call: { callId: `c${seq}` } as never,
});

describe('LiveStreamService', () => {
  let sockets: FakeSocket[];
  let random: number;
  let service: LiveStreamService;
  let statuses: ConnectionStatus[];
  let subs: Subscription;

  const last = (): FakeSocket => sockets[sockets.length - 1]!;
  const listen = (): Subscription => {
    const sub = service.messages$.subscribe();
    subs.add(sub);
    return sub;
  };
  // Opens the newest socket and completes the handshake.
  const goLive = (epoch = 1): FakeSocket => {
    const s = last();
    s.open();
    s.server.next(subscribed(epoch));
    return s;
  };
  const fail = (): void => last().server.error(new Error('connection lost'));

  beforeEach(() => {
    vi.useFakeTimers();
    sockets = [];
    random = 0;
    subs = new Subscription();
    TestBed.configureTestingModule({
      providers: [
        { provide: WEBSOCKET_FACTORY, useValue: fakeFactory(sockets) },
        { provide: BACKOFF_RANDOM, useValue: () => random },
      ],
    });
    service = TestBed.inject(LiveStreamService);
    statuses = [];
    subs.add(service.status$.subscribe((s) => statuses.push(s)));
  });

  afterEach(() => {
    subs.unsubscribe();
    vi.advanceTimersByTime(0);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('connects on the first subscriber to the same-origin socket and sends subscribe once it opens', () => {
    expect(sockets).toHaveLength(0);
    listen();
    expect(sockets).toHaveLength(1);
    expect(last().cfg.url).toBe(`ws://${location.host}/api/v1/ws`);
    expect(last().sent).toEqual([]);
    last().open();
    expect(last().sent).toEqual([{ type: 'subscribe', v: 1, replayEpoch: null, lastSeq: null }]);
  });

  it('shares one socket between subscribers and closes it when the last one leaves', () => {
    const a = listen();
    const b = listen();
    expect(sockets).toHaveLength(1);
    a.unsubscribe();
    expect(last().connected).toBe(true);
    b.unsubscribe();
    vi.advanceTimersByTime(0);
    expect(last().connected).toBe(false);
  });

  it('keeps the socket when a subscriber leaves and another arrives in the same turn (a filter change)', () => {
    const a = listen();
    a.unsubscribe();
    listen();
    vi.advanceTimersByTime(0);
    expect(sockets).toHaveLength(1);
    expect(last().connected).toBe(true);
  });

  it('delivers server messages to subscribers', () => {
    const received: ServerMessage[] = [];
    subs.add(service.messages$.subscribe((m) => received.push(m)));
    goLive();
    last().server.next(upsert(7));
    expect(received.map((m) => m.type)).toEqual(['subscribed', 'call.upserted']);
  });

  it('goes reconnecting -> live once subscribed', () => {
    listen();
    last().open();
    expect(statuses).toEqual(['reconnecting']);
    last().server.next(subscribed());
    expect(statuses).toEqual(['reconnecting', 'live']);
  });

  it('sends the last epoch and seq when it reconnects', () => {
    listen();
    goLive(3);
    last().server.next(upsert(41, 3));
    last().server.next(upsert(42, 3));
    expect([service.lastEpoch, service.lastSeq]).toEqual([3, 42]);

    fail();
    expect(statuses.at(-1)).toBe('reconnecting');
    vi.advanceTimersByTime(1250);
    expect(sockets).toHaveLength(2);
    last().open();
    expect(last().sent).toEqual([{ type: 'subscribe', v: 1, replayEpoch: 3, lastSeq: 42 }]);
  });

  it('forgets the last seq when the epoch changes, since seqs restart with each epoch', () => {
    listen();
    goLive(3);
    last().server.next(upsert(42, 3));
    last().server.next(reloaded(4));
    expect([service.lastEpoch, service.lastSeq]).toEqual([4, null]);
  });

  it.each([0, 0.999])('waits 1 s, 2 s, then 4 s plus up to 250 ms of jitter between failures (random = %s)', (r) => {
    random = r;
    listen();
    for (const [lo, hi] of [[1000, 1250], [2000, 2250], [4000, 4250]] as const) {
      const before = sockets.length;
      fail();
      vi.advanceTimersByTime(lo - 1);
      expect(sockets).toHaveLength(before);
      vi.advanceTimersByTime(hi - lo + 1);
      expect(sockets).toHaveLength(before + 1);
    }
  });

  it('caps the backoff at 30 s', () => {
    random = 0.999;
    listen();
    for (let i = 0; i < 5; i++) {
      fail();
      vi.advanceTimersByTime(30_250);
    }
    expect(sockets).toHaveLength(6);
    fail(); // the sixth failure would wait 32 s uncapped
    vi.advanceTimersByTime(29_999);
    expect(sockets).toHaveLength(6);
    vi.advanceTimersByTime(251);
    expect(sockets).toHaveLength(7);
  });

  it('restarts the backoff at 1 s after a successful connection', () => {
    listen();
    fail();
    vi.advanceTimersByTime(1250);
    fail();
    vi.advanceTimersByTime(2250);
    goLive();
    fail();
    vi.advanceTimersByTime(1250);
    expect(sockets).toHaveLength(4);
  });

  it('reports offline after 3 consecutive failures, keeps retrying, and goes live again', () => {
    listen();
    fail();
    vi.advanceTimersByTime(1250);
    fail();
    expect(statuses.at(-1)).toBe('reconnecting');
    vi.advanceTimersByTime(2250);
    fail();
    expect(statuses.at(-1)).toBe('offline');
    vi.advanceTimersByTime(4250);
    expect(sockets).toHaveLength(4);
    goLive();
    expect(statuses.at(-1)).toBe('live');
  });

  it('does not count a dropped live connection as a failed attempt: offline after 3 failed reconnects', () => {
    listen();
    goLive();
    fail(); // the drop
    expect(statuses.at(-1)).toBe('reconnecting');
    vi.advanceTimersByTime(1250);
    fail(); // attempt 1
    vi.advanceTimersByTime(2250);
    fail(); // attempt 2
    expect(statuses.at(-1)).toBe('reconnecting');
    vi.advanceTimersByTime(4250);
    fail(); // attempt 3
    expect(statuses.at(-1)).toBe('offline');
  });

  it('reports offline after the first failure when the browser says it is offline', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    listen();
    fail();
    expect(statuses.at(-1)).toBe('offline');
  });

  describe('browser online/offline events', () => {
    it('goes offline at once on the offline event, while the socket is still up', () => {
      listen();
      goLive();
      window.dispatchEvent(new Event('offline'));
      expect(statuses.at(-1)).toBe('offline');
    });

    it('reconnects immediately on the online event, with the backoff reset', () => {
      listen();
      for (let i = 0; i < 3; i++) {
        fail();
        vi.advanceTimersByTime(30_000);
      }
      expect(statuses.at(-1)).toBe('offline');
      const before = sockets.length;
      fail();
      window.dispatchEvent(new Event('online'));
      expect(sockets).toHaveLength(before + 1);
      expect(last().connected).toBe(true);
      // The next failure waits 1 s again, not the grown delay.
      fail();
      vi.advanceTimersByTime(1250);
      expect(sockets).toHaveLength(before + 2);
    });

    it('leaves a live connection alone on the online event', () => {
      listen();
      goLive();
      window.dispatchEvent(new Event('online'));
      expect(sockets).toHaveLength(1);
      expect(statuses.at(-1)).toBe('live');
    });

    it('stops listening once nobody is subscribed', () => {
      const sub = listen();
      goLive();
      sub.unsubscribe();
      vi.advanceTimersByTime(0);
      window.dispatchEvent(new Event('offline'));
      expect(statuses.at(-1)).not.toBe('offline');
    });
  });

  it('reconnects when the server closes the socket cleanly', () => {
    listen();
    goLive();
    last().server.complete();
    vi.advanceTimersByTime(1250);
    expect(sockets).toHaveLength(2);
  });

  describe('liveness', () => {
    it('reconnects after 10 s without a message while the replay is running', () => {
      listen();
      const first = goLive();
      first.server.next(tick());
      vi.advanceTimersByTime(9_000);
      first.server.next(tick()); // any message restarts the 10 s window
      vi.advanceTimersByTime(9_999);
      expect(first.connected).toBe(true);
      vi.advanceTimersByTime(1);
      expect(first.connected).toBe(false);
      expect(statuses.at(-1)).toBe('reconnecting');
      vi.advanceTimersByTime(1250);
      expect(sockets).toHaveLength(2);
    });

    it('is suspended once the replay has finished', () => {
      listen();
      const first = goLive();
      first.server.next(tick());
      first.server.next(finished());
      vi.advanceTimersByTime(60_000);
      expect(first.connected).toBe(true);
      expect(sockets).toHaveLength(1);
    });

    it('stays off on a connection that has not seen the replay running (it may have finished before we connected)', () => {
      listen();
      const first = goLive();
      vi.advanceTimersByTime(60_000);
      expect(first.connected).toBe(true);
    });

    it('reconnects when the socket opens but the handshake never completes', () => {
      listen();
      expect(vi.getTimerCount()).toBe(0); // nothing is armed before the socket opens
      const first = last();
      first.open();
      vi.advanceTimersByTime(9_999);
      expect(first.connected).toBe(true);
      vi.advanceTimersByTime(1);
      expect(first.connected).toBe(false);
      vi.advanceTimersByTime(1250);
      expect(sockets).toHaveLength(2);
    });

    it('re-arms after a reload restarts the replay', () => {
      listen();
      const first = goLive();
      first.server.next(tick());
      first.server.next(finished());
      first.server.next(reloaded(2));
      vi.advanceTimersByTime(10_000);
      expect(first.connected).toBe(false);
    });
  });

  it('leaves no timers behind when the last subscriber leaves', () => {
    const a = listen();
    goLive();
    last().server.next(tick()); // arms the liveness timer
    a.unsubscribe();
    vi.advanceTimersByTime(0);
    expect(vi.getTimerCount()).toBe(0);

    const b = listen();
    fail(); // schedules a reconnect
    b.unsubscribe();
    vi.advanceTimersByTime(0);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(2);
  });
});
