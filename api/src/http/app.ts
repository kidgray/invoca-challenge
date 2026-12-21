import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { pino } from 'pino';
import { pinoHttp } from 'pino-http';

// Later tasks add fields (clock, repositories, ...).
export interface AppDeps {}

// design §8: errors are RFC 9457 problem+json.
function sendProblem(res: express.Response, status: number, title: string, detail?: string): void {
  res
    .status(status)
    .type('application/problem+json')
    .send(JSON.stringify({ type: 'about:blank', title, status, ...(detail ? { detail } : {}) }));
}

const notFound: RequestHandler = (_req, res) => {
  sendProblem(res, 404, 'Not Found');
};

// Unknown errors never leak messages or stacks to the client; pino-http logs them.
const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  req.log.error({ err }, 'unhandled error');
  sendProblem(res, 500, 'Internal Server Error');
};

export function createApp(_deps: AppDeps): express.Express {
  const app = express();
  const logger = pino({ level: process.env['LOG_LEVEL'] ?? 'info' });
  app.use(pinoHttp({ logger }));
  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
