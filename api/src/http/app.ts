import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { pino, type Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import type { ReplayEngine } from '../replay/replay-engine.js';
import { problem } from './problem.js';
import { createRoutes } from './routes.js';

export interface AppDeps {
  engine: ReplayEngine;
  dataQuality: { rowsRead: number; rejected: Record<string, number> };
  dataset: { firstCallAt: string; lastCallAt: string };
  replay: { start: string; speed: number };
}

const notFound: RequestHandler = (_req, res) => {
  problem(res, 404, 'Not Found');
};

// Unknown errors never leak messages or stacks to the client; pino-http logs them.
const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  req.log.error({ err }, 'unhandled error');
  problem(res, 500, 'Internal Server Error');
};

// The caller owns the logger, so one validated LOG_LEVEL governs every module; tests default to silent.
export function createApp(deps: AppDeps, logger: Logger = pino({ level: 'silent' })): express.Express {
  const app = express();
  app.use(pinoHttp({ logger }));
  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.use('/api/v1', createRoutes(deps));
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
