import http from 'node:http';
import { resolve } from 'node:path';
import { pino } from 'pino';
import { z } from 'zod';
import { createApp } from './http/app.js';
import { loadDataset } from './ingestion/csv.js';
import { createRealtimeHub } from './realtime/hub.js';
import { createReplayEngine } from './replay/replay-engine.js';

const logger = pino({ level: process.env['LOG_LEVEL'] ?? 'info' });

const envSchema = z.object({
  DATA_DIR: z.string().min(1).default('../challenge-docs'),
  REPLAY_START: z.iso.datetime({ offset: true }).default('2026-10-29T12:00:00Z'),
  REPLAY_SPEED: z.coerce.number().positive().default(60),
  PROVISIONAL_HOURS: z.coerce.number().positive().default(72),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
});

// Fail fast on bad configuration, before touching data or the network.
const parsedEnv = envSchema.safeParse(process.env);
if (!parsedEnv.success) {
  logger.fatal({ issues: parsedEnv.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) }, 'invalid environment configuration');
  process.exit(1);
}
const env = parsedEnv.data;

const dataset = loadDataset(resolve(env.DATA_DIR));
logger.info({ rowsRead: dataset.rowsRead, rejected: dataset.rejected }, 'dataset loaded');

// A boot-unique epoch: after a restart, seqs start over, and a client still holding the old epoch
// must get a snapshot resync rather than resume from a seq this process never issued (design §6.3).
const engine = createReplayEngine({
  dataset, start: new Date(env.REPLAY_START), speed: env.REPLAY_SPEED,
  provisionalHours: env.PROVISIONAL_HOURS, realNow: Date.now, initialEpoch: Math.floor(Date.now() / 1000),
});
engine.boot();

const starts = dataset.rows.map((r) => r.startedAt).sort();
const app = createApp({
  engine,
  dataQuality: { rowsRead: dataset.rowsRead, rejected: dataset.rejected },
  dataset: { firstCallAt: starts[0] ?? env.REPLAY_START, lastCallAt: starts[starts.length - 1] ?? env.REPLAY_START },
  replay: { start: env.REPLAY_START, speed: env.REPLAY_SPEED },
});

// A throwing listener would abort a tick's delivery; keep the loop alive and log it.
const ticker = setInterval(() => {
  try {
    engine.tick();
  } catch (err) {
    logger.error({ err }, 'replay tick failed');
  }
}, 100);

const server = http.createServer(app).listen(env.PORT, () => {
  logger.info({ port: env.PORT }, 'api listening');
});
const hub = createRealtimeHub({ server, engine });

let shuttingDown = false;
function shutdown(): void {
  if (shuttingDown) return; // a second signal must not restart the sequence
  shuttingDown = true;
  // Open sockets or keep-alive connections can stall close(); do not hang the container.
  setTimeout(() => process.exit(1), 5000).unref();
  clearInterval(ticker);
  void hub.close()
    .then(() => { server.close(() => process.exit(0)); })
    .catch((err: unknown) => { logger.error({ err }, 'shutdown failed'); process.exit(1); });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
