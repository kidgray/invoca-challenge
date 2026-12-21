import type http from 'node:http';
import { pino } from 'pino';
import { WebSocketServer, type WebSocket, type RawData } from 'ws';
import type { ClientMessage, ServerMessage } from '../contracts/messages.js';
import type { ReplayEngine } from '../replay/replay-engine.js';

export interface RealtimeHub { broadcast(msg: ServerMessage): void; clientCount(): number; close(): Promise<void> }

export interface HubOptions {
  server: http.Server; engine: ReplayEngine; path?: string;
  pingIntervalMs?: number; tickIntervalMs?: number; maxBufferedBytes?: number; resyncMaxEvents?: number;
}

type Body = ServerMessage extends infer M ? (M extends ServerMessage ? Omit<M, 'v' | 'replayEpoch' | 'emittedAt' | 'asOf' | 'dataNow'> : never) : never;

interface Client { ws: WebSocket; isAlive: boolean; subscribed: boolean }

// NFR-7: absent/null or a safe integer at or above `min`. Without this, a string or fractional
// cursor reaches handleSubscribe's `<=` and `-` comparisons, where JS coercion decides the resync path.
function isCursor(v: unknown, min = Number.MIN_SAFE_INTEGER): boolean {
  if (v === undefined || v === null) return true;
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= min;
}

// An invalid cursor is handled like any other non-subscribe message (close 1008), so a bad client gets no partial replay.
function parseSubscribe(raw: RawData): ClientMessage | null {
  try {
    const m = JSON.parse(String(raw)) as Partial<ClientMessage> | null;
    if (m === null || typeof m !== 'object' || m.type !== 'subscribe' || m.v !== 1) return null;
    if (!isCursor(m.replayEpoch) || !isCursor(m.lastSeq, 0)) return null;
    return { type: 'subscribe', v: 1, replayEpoch: m.replayEpoch ?? null, lastSeq: m.lastSeq ?? null };
  } catch { return null; }
}

// design §6.2-6.3: subscribe/resync handshake, push of engine events, heartbeat.
export function createRealtimeHub(opts: HubOptions): RealtimeHub {
  const { server, engine } = opts;
  const path = opts.path ?? '/api/v1/ws';
  const pingMs = opts.pingIntervalMs ?? 15_000;
  const tickMs = opts.tickIntervalMs ?? 2_000;
  const maxBuffered = opts.maxBufferedBytes ?? 1_000_000;
  const resyncMax = opts.resyncMaxEvents ?? 1_000;
  const logger = pino({ level: process.env['LOG_LEVEL'] ?? 'info' });

  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set<Client>();

  // Stamped at send time, so a reload mid-delivery shows up through the epoch and clients discard it.
  function stamp(body: Body): ServerMessage {
    const s = engine.snapshot();
    return { v: 1, replayEpoch: s.replayEpoch, emittedAt: new Date().toISOString(), asOf: s.asOf, dataNow: s.dataNow, ...body } as ServerMessage;
  }

  // Never throws: a failing client must not stop delivery to the others.
  function send(c: Client, body: Body): void {
    try {
      if (c.ws.bufferedAmount > maxBuffered) { c.ws.terminate(); return; }
      c.ws.send(JSON.stringify(stamp(body)));
    } catch (err) {
      logger.debug({ err }, 'websocket send failed');
    }
  }

  function fanOut(body: Body): void {
    for (const c of clients) if (c.subscribed) send(c, body);
  }

  function handleSubscribe(c: Client, m: ClientMessage): void {
    const snap = engine.snapshot();
    const events = engine.repos().events;
    // A lastSeq past the log means it came from another process's log (design §6.3): replaying
    // would send nothing and the client would then skip every new event up to its stale seq.
    const maxSeq = events.maxSeq();
    const canReplay = m.replayEpoch === snap.replayEpoch && m.lastSeq !== null
      && m.lastSeq <= maxSeq && maxSeq - m.lastSeq <= resyncMax;
    if (!canReplay || m.lastSeq === null) {
      send(c, { type: 'subscribed', resync: 'snapshot' });
    } else {
      send(c, { type: 'subscribed', resync: 'replay' });
      const calls = engine.repos().calls;
      for (const e of events.since(m.lastSeq, resyncMax)) {
        if (e.change === 'unchanged') continue;
        send(c, { type: 'call.upserted', seq: e.seq, change: e.change, call: calls.toDto(e.payload) });
      }
    }
    c.subscribed = true;
  }

  wss.on('connection', (ws) => {
    const c: Client = { ws, isAlive: true, subscribed: false };
    clients.add(c);
    ws.on('pong', () => { c.isAlive = true; });
    ws.on('error', (err) => logger.debug({ err }, 'websocket error'));
    ws.on('close', () => { clients.delete(c); });
    ws.on('message', (raw) => {
      if (c.subscribed) return; // later client messages are ignored
      const m = parseSubscribe(raw);
      if (m === null) { ws.close(1008, 'expected subscribe'); return; }
      try { handleSubscribe(c, m); } catch (err) { logger.debug({ err }, 'subscribe failed'); ws.close(1011); }
    });
  });

  const onUpgrade = (req: http.IncomingMessage, socket: import('node:stream').Duplex, head: Buffer): void => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (pathname !== path) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  };
  server.on('upgrade', onUpgrade);

  const offs = [
    engine.onEvent((e) => fanOut({ type: 'call.upserted', seq: e.seq, change: e.change, call: e.call })),
    engine.onFinished(() => fanOut({ type: 'replay.finished' })),
    engine.onReloaded(() => fanOut({ type: 'replay.reloaded' })),
  ];

  const tickTimer = setInterval(() => {
    if (engine.snapshot().state === 'replaying') fanOut({ type: 'clock.tick' });
  }, tickMs);
  const pingTimer = setInterval(() => {
    for (const c of [...clients]) {
      if (!c.isAlive) { c.ws.terminate(); continue; }
      c.isAlive = false;
      try { c.ws.ping(); } catch (err) { logger.debug({ err }, 'websocket ping failed'); }
    }
  }, pingMs);

  let closing: Promise<void> | null = null;
  return {
    broadcast: (msg) => {
      const text = JSON.stringify(msg);
      for (const c of clients) {
        if (!c.subscribed) continue;
        try { c.ws.send(text); } catch (err) { logger.debug({ err }, 'websocket send failed'); }
      }
    },
    clientCount: () => clients.size,
    close: () => closing ??= new Promise<void>((resolve) => {
      clearInterval(tickTimer); clearInterval(pingTimer);
      offs.forEach((off) => off());
      server.off('upgrade', onUpgrade);
      for (const c of clients) c.ws.terminate();
      clients.clear();
      wss.close(() => resolve());
    }),
  };
}
