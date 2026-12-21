import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { createRealtimeHub, type RealtimeHub } from './hub.js';
import type { ReplayEngine, AppliedEvent } from '../replay/replay-engine.js';
import type { ServerMessage } from '../contracts/messages.js';
import type { CallDto } from '../contracts/domain.js';
import type { SinceEvent } from '../repositories/events-repo.js';

function fakeEngine(initial: { epoch?: number; events?: SinceEvent[]; state?: 'replaying' | 'finished' } = {}) {
  const eventL = new Set<(e: AppliedEvent) => void>();
  const finL = new Set<() => void>();
  const reloadL = new Set<() => void>();
  const s = { epoch: initial.epoch ?? 1, events: initial.events ?? [], state: initial.state ?? 'replaying' };
  const engine = {
    snapshot: () => ({ asOf: '2026-10-29T12:00:00.000Z', dataNow: '2026-10-29T12:00:00.000Z',
      provisionalFrom: '2026-10-26T12:00:00.000Z', replayEpoch: s.epoch, seq: s.events.length, state: s.state }),
    repos: () => ({
      events: {
        maxSeq: () => s.events.reduce((m, e) => Math.max(m, e.seq), 0),
        since: (seq: number, limit: number) => s.events.filter((e) => e.seq > seq).slice(0, limit),
      },
      calls: { toDto: (row: { callId: string }) => ({ callId: row.callId }) as unknown as CallDto },
    }),
    onEvent: (l: (e: AppliedEvent) => void) => { eventL.add(l); return () => { eventL.delete(l); }; },
    onFinished: (l: () => void) => { finL.add(l); return () => { finL.delete(l); }; },
    onReloaded: (l: () => void) => { reloadL.add(l); return () => { reloadL.delete(l); }; },
  } as unknown as ReplayEngine;
  return {
    engine, s,
    emitEvent: (e: AppliedEvent) => eventL.forEach((l) => l(e)),
    emitFinished: () => finL.forEach((l) => l()),
    emitReloaded: () => reloadL.forEach((l) => l()),
    listenerCount: () => eventL.size + finL.size + reloadL.size,
  };
}

const ev = (seq: number, change: SinceEvent['change'] = 'created'): SinceEvent =>
  ({ seq, change, callId: `c${seq}`, payload: { callId: `c${seq}` } as SinceEvent['payload'] });

let server: Server;
let hub: RealtimeHub;
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const w of sockets.splice(0)) w.terminate();
  await hub.close();
  await new Promise<void>((r) => server.close(() => r()));
});

async function start(engine: ReplayEngine, opts: Partial<Parameters<typeof createRealtimeHub>[0]> = {}) {
  server = createServer();
  hub = createRealtimeHub({ server, engine, ...opts });
  await new Promise<void>((r) => server.listen(0, r));
  return (server.address() as AddressInfo).port;
}

// Collects messages and lets a test await the next n.
function connect(port: number, path = '/api/v1/ws') {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  sockets.push(ws);
  const msgs: ServerMessage[] = [];
  const waiters: Array<() => void> = [];
  ws.on('message', (d) => { msgs.push(JSON.parse(String(d)) as ServerMessage); waiters.splice(0).forEach((w) => w()); });
  const open = new Promise<void>((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  const closed = new Promise<number>((res) => ws.on('close', (code) => res(code)));
  const closedReason = new Promise<string>((res) => ws.on('close', (_code, reason) => res(String(reason))));
  const next = async (n: number) => {
    while (msgs.length < n) await new Promise<void>((r) => waiters.push(r));
    return msgs;
  };
  const subscribe = (replayEpoch: number | null, lastSeq: number | null) =>
    ws.send(JSON.stringify({ type: 'subscribe', v: 1, replayEpoch, lastSeq }));
  return { ws, msgs, open, closed, closedReason, next, subscribe };
}

describe('realtime hub', () => {
  it('answers a null-epoch subscribe with a snapshot resync', async () => {
    const f = fakeEngine();
    const c = connect(await start(f.engine));
    await c.open; c.subscribe(null, null);
    const [m] = await c.next(1);
    expect(m).toMatchObject({ type: 'subscribed', resync: 'snapshot', v: 1, replayEpoch: 1 });
    expect(typeof m?.emittedAt).toBe('string');
  });

  it('announces the replay state on subscribe, so a client joining after the finish is not told it is replaying (design §6.2)', async () => {
    const replaying = fakeEngine();
    const a = connect(await start(replaying.engine));
    await a.open; a.subscribe(null, null);
    expect((await a.next(1))[0]).toMatchObject({ type: 'subscribed', replayState: 'replaying' });
    await hub.close();
    const finished = fakeEngine({ state: 'finished' });
    const b = connect(await start(finished.engine));
    await b.open; b.subscribe(1, 0);
    expect((await b.next(1))[0]).toMatchObject({ type: 'subscribed', resync: 'replay', replayState: 'finished' });
  });

  it('closes a socket that sends an oversized frame (maxPayload)', async () => {
    const f = fakeEngine();
    const c = connect(await start(f.engine));
    await c.open;
    c.ws.send('x'.repeat(8192));
    expect(await c.closed).toBe(1009);
  });

  it('replays events after lastSeq in order, skipping unchanged rows', async () => {
    const f = fakeEngine({ events: [ev(1), ev(2), ev(3), ev(4, 'unchanged'), ev(5, 'updated')] });
    const c = connect(await start(f.engine));
    await c.open; c.subscribe(1, 2);
    const msgs = await c.next(3);
    expect(msgs.map((m) => m.type)).toEqual(['subscribed', 'call.upserted', 'call.upserted']);
    expect(msgs[0]).toMatchObject({ resync: 'replay' });
    expect(msgs.slice(1)).toMatchObject([{ seq: 3, change: 'created' }, { seq: 5, change: 'updated' }]);
  });

  it('takes the replay path at exactly resyncMaxEvents and a snapshot at one more', async () => {
    const f = fakeEngine({ events: [ev(1), ev(2), ev(3)] });
    const port = await start(f.engine, { resyncMaxEvents: 2 });
    const a = connect(port); await a.open; a.subscribe(1, 1);
    expect((await a.next(1))[0]).toMatchObject({ resync: 'replay' });
    const b = connect(port); await b.open; b.subscribe(1, 0);
    expect((await b.next(1))[0]).toMatchObject({ resync: 'snapshot' });
  });

  it('snapshots when lastSeq is past the server log (a restarted server reusing the epoch), replays at exactly maxSeq', async () => {
    const f = fakeEngine({ events: [ev(1), ev(2)] });
    const port = await start(f.engine);
    const ahead = connect(port); await ahead.open; ahead.subscribe(1, 5);
    expect((await ahead.next(1))[0]).toMatchObject({ type: 'subscribed', resync: 'snapshot' });
    const caughtUp = connect(port); await caughtUp.open; caughtUp.subscribe(1, 2);
    expect((await caughtUp.next(1))[0]).toMatchObject({ type: 'subscribed', resync: 'replay' });
  });

  it('snapshots when the epoch differs', async () => {
    const f = fakeEngine({ epoch: 2, events: [ev(1)] });
    const c = connect(await start(f.engine));
    await c.open; c.subscribe(1, 0);
    expect((await c.next(1))[0]).toMatchObject({ resync: 'snapshot', replayEpoch: 2 });
  });

  it('closes 1008 on a non-subscribe first message and on invalid JSON', async () => {
    const f = fakeEngine();
    const port = await start(f.engine);
    const a = connect(port); await a.open; a.ws.send(JSON.stringify({ type: 'hello' }));
    expect(await a.closed).toBe(1008);
    const b = connect(port); await b.open; b.ws.send('not json');
    expect(await b.closed).toBe(1008);
  });

  // NFR-7: a non-integer or wrong-typed cursor must not reach the replay comparisons, where JS
  // coercion ('3' <= 5, '3' - 1) would otherwise decide the resync path.
  it.each([
    ['a string lastSeq', { replayEpoch: 1, lastSeq: '2' }],
    ['a negative lastSeq', { replayEpoch: 1, lastSeq: -1 }],
    ['a fractional lastSeq', { replayEpoch: 1, lastSeq: 1.5 }],
    ['a string replayEpoch', { replayEpoch: '1', lastSeq: null }],
    ['a fractional replayEpoch', { replayEpoch: 1.5, lastSeq: null }],
  ])('closes 1008 on a subscribe with %s', async (_label, body) => {
    const f = fakeEngine({ events: [ev(1), ev(2)] });
    const c = connect(await start(f.engine));
    await c.open; c.ws.send(JSON.stringify({ type: 'subscribe', v: 1, ...body }));
    expect(await c.closed).toBe(1008);
  });

  it('accepts a subscribe with an integer replayEpoch and lastSeq 0', async () => {
    const f = fakeEngine({ events: [ev(1)] });
    const c = connect(await start(f.engine));
    await c.open; c.subscribe(1, 0);
    expect((await c.next(1))[0]).toMatchObject({ type: 'subscribed', resync: 'replay' });
  });

  it('ignores messages after subscribe', async () => {
    const f = fakeEngine();
    const c = connect(await start(f.engine));
    await c.open; c.subscribe(null, null); await c.next(1);
    c.ws.send(JSON.stringify({ type: 'hello' }));
    await new Promise((r) => setTimeout(r, 50));
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('pushes engine events, finished and reloaded to subscribed clients only', async () => {
    const f = fakeEngine();
    const port = await start(f.engine);
    const sub = connect(port); const idle = connect(port);
    await Promise.all([sub.open, idle.open]);
    sub.subscribe(null, null); await sub.next(1);
    f.emitEvent({ seq: 7, change: 'outcome_resolved', call: { callId: 'c7' } as unknown as CallDto });
    f.emitFinished(); f.s.epoch = 2; f.emitReloaded();
    const msgs = await sub.next(4);
    expect(msgs.slice(1).map((m) => m.type)).toEqual(['call.upserted', 'replay.finished', 'replay.reloaded']);
    expect(msgs[1]).toMatchObject({ seq: 7, change: 'outcome_resolved' });
    expect(msgs[3]).toMatchObject({ replayEpoch: 2 });
    expect(idle.msgs).toHaveLength(0);
    expect(hub.clientCount()).toBe(2);
  });

  it('sends clock.tick while replaying and stops once finished', async () => {
    const f = fakeEngine();
    const c = connect(await start(f.engine, { tickIntervalMs: 20 }));
    await c.open; c.subscribe(null, null);
    const msgs = await c.next(2);
    expect(msgs[1]?.type).toBe('clock.tick');
    f.s.state = 'finished';
    await new Promise((r) => setTimeout(r, 40));
    const count = c.msgs.length;
    await new Promise((r) => setTimeout(r, 80));
    expect(c.msgs.length).toBe(count);
  });

  it('refuses an upgrade on another path', async () => {
    const f = fakeEngine();
    const c = connect(await start(f.engine), '/other');
    await expect(c.open).rejects.toBeDefined();
  });

  it('accepts a query string on the ws path', async () => {
    const f = fakeEngine();
    const c = connect(await start(f.engine), '/api/v1/ws?x=1');
    await c.open; c.subscribe(null, null);
    expect((await c.next(1))[0]?.type).toBe('subscribed');
  });

  it('terminates clients that never pong', async () => {
    const f = fakeEngine();
    const port = await start(f.engine, { pingIntervalMs: 30 });
    const c = connect(port); await c.open;
    // A raw client that does not auto-pong.
    c.ws.pong = () => undefined;
    (c.ws as unknown as { _receiver: { removeAllListeners(e: string): void } })._receiver.removeAllListeners('ping');
    await c.closed;
    await vi.waitFor(() => expect(hub.clientCount()).toBe(0));
  });

  it('keeps live clients that answer pings', async () => {
    const f = fakeEngine();
    const c = connect(await start(f.engine, { pingIntervalMs: 20 }));
    await c.open;
    await new Promise((r) => setTimeout(r, 120));
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('terminates a client over the buffered-bytes limit without affecting others', async () => {
    const f = fakeEngine();
    const port = await start(f.engine, { maxBufferedBytes: -1 });
    const c = connect(port); await c.open; c.subscribe(null, null);
    await c.closed;
    await vi.waitFor(() => expect(hub.clientCount()).toBe(0));
  });

  it('close() unsubscribes engine listeners and drops clients', async () => {
    const f = fakeEngine();
    const c = connect(await start(f.engine));
    await c.open;
    expect(f.listenerCount()).toBe(3);
    await hub.close();
    expect(f.listenerCount()).toBe(0);
    await c.closed;
  });

  describe('subscribe validation', () => {
    it('treats absent replayEpoch and lastSeq as a valid first subscribe', async () => {
      const f = fakeEngine({ events: [ev(1)] });
      const c = connect(await start(f.engine));
      await c.open; c.ws.send(JSON.stringify({ type: 'subscribe', v: 1 }));
      expect((await c.next(1))[0]).toMatchObject({ type: 'subscribed', resync: 'snapshot' });
    });

    it.each([
      ['a lastSeq of 1e300', { replayEpoch: 1, lastSeq: 1e300 }],
      ['a boolean lastSeq', { replayEpoch: 1, lastSeq: true }],
      ['an object lastSeq', { replayEpoch: 1, lastSeq: {} }],
      ['a negative replayEpoch', { replayEpoch: -1, lastSeq: null }],
      ['an unsafe replayEpoch', { replayEpoch: 2 ** 60, lastSeq: null }],
    ])('closes 1008 "invalid subscribe" on %s', async (_label, body) => {
      const f = fakeEngine({ events: [ev(1)] });
      const c = connect(await start(f.engine));
      await c.open; c.ws.send(JSON.stringify({ type: 'subscribe', v: 1, ...body }));
      expect(await c.closed).toBe(1008);
      expect(await c.closedReason).toBe('invalid subscribe');
    });

    it('closes 1008 "invalid subscribe" on a wrong message type and on invalid JSON', async () => {
      const f = fakeEngine();
      const port = await start(f.engine);
      const a = connect(port); await a.open; a.ws.send(JSON.stringify({ type: 'hello' }));
      expect(await a.closedReason).toBe('invalid subscribe');
      const b = connect(port); await b.open; b.ws.send('not json');
      expect(await b.closedReason).toBe('invalid subscribe');
    });

    it('accepts a millisecond-sized replayEpoch, the way a boot-time epoch is seeded', async () => {
      const epoch = 1_800_000_000_000;
      const f = fakeEngine({ epoch, events: [ev(1)] });
      const c = connect(await start(f.engine));
      await c.open; c.subscribe(epoch, 0);
      expect((await c.next(1))[0]).toMatchObject({ type: 'subscribed', resync: 'replay', replayEpoch: epoch });
    });
  });
});
