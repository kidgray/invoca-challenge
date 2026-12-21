import http from 'node:http';
import { resolve } from 'node:path';
import { pino } from 'pino';
import { z } from 'zod';
import { createApp } from './http/app.js';
import { loadDataset, type Dataset } from './ingestion/csv.js';
import { createLogThrottle } from './log-throttle.js';
import { createRealtimeHub } from './realtime/hub.js';
import { createReplayEngine } from './replay/replay-engine.js';

// The level is applied once the environment is validated, so an invalid LOG_LEVEL is reported, not thrown by pino.
const logger = pino({ level: 'info' });

const envSchema = z.object({
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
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
logger.level = env.LOG_LEVEL;

let dataset: Dataset;
try {
  dataset = loadDataset(resolve(env.DATA_DIR));
} catch (err) {
  // A missing file or malformed reference row has no useful recovery; exit non-zero so compose reports it.
  logger.fatal({ err }, 'failed to load dataset');
  process.exit(1);
}
logger.info({ rowsRead: dataset.rowsRead, rejected: dataset.rejected }, 'dataset loaded');

// A boot-unique epoch: after a restart, seqs start over, and a client still holding the old epoch
// must get a snapshot resync rather than resume from a seq this process never issued (design §6.3).
// Milliseconds, not seconds: a process that reloads often could otherwise reach the epoch a quick
// restart seeds. Date.now() stays well inside Number.MAX_SAFE_INTEGER, so it survives JSON and the client.
const engine = createReplayEngine({
  dataset, start: new Date(env.REPLAY_START), speed: env.REPLAY_SPEED,
  provisionalHours: env.PROVISIONAL_HOURS, realNow: Date.now, initialEpoch: Date.now(),
});
engine.boot();

const starts = dataset.rows.map((r) => r.startedAt).sort();
const app = createApp({
  engine,
  dataQuality: { rowsRead: dataset.rowsRead, rejected: dataset.rejected },
  dataset: { firstCallAt: starts[0] ?? env.REPLAY_START, lastCallAt: starts[starts.length - 1] ?? env.REPLAY_START },
  replay: { start: env.REPLAY_START, speed: env.REPLAY_SPEED },
});

// A throwing listener would abort a tick's delivery; keep the loop alive and log it. A persistent fault
// would repeat ten times a second, so only the first is logged, then one per 10 s with a suppressed count.
const tickErrors = createLogThrottle(10_000);
const ticker = setInterval(() => {
  try {
    engine.tick();
  } catch (err) {
    const { log, suppressed } = tickErrors.attempt();
    if (log) logger.error({ err, suppressed }, 'replay tick failed');
  }
}, 100);

const server = http.createServer(app).listen(env.PORT, () => {
  logger.info({ port: env.PORT }, 'api listening');
});
const hub = createRealtimeHub({ server, engine });

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) {
    // A second signal means the operator is done waiting.
    logger.warn({ signal }, 'second signal received, forcing exit');
    process.exit(1);
  }
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  // Open sockets or keep-alive connections can stall close(); do not hang the container.
  setTimeout(() => {
    logger.error('graceful shutdown did not finish within 5 s, exiting');
    process.exit(1);
  }, 5000).unref();
  clearInterval(ticker);
  void hub.close()
    .then(() => { server.close(() => process.exit(0)); })
    .catch((err: unknown) => { logger.error({ err }, 'shutdown failed'); process.exit(1); });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
