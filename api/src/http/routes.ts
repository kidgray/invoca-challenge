import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { MetaDto } from '../contracts/api.js';
import type { CallDto } from '../contracts/domain.js';
import { CHANNELS, CHANNEL_LABELS, OUTCOME_FILTER_VALUES } from '../contracts/domain.js';
import type { Selection } from '../contracts/selection.js';
import { outcomesBySource, volume, type MetricsContext } from '../services/metrics.js';
import type { AppDeps } from './app.js';
import { envelope } from './envelope.js';
import { problem } from './problem.js';
import { parseSelectionQuery } from './query-schema.js';

const intervalSchema = z.enum(['hour', 'day']).default('day');

export function createRoutes(deps: AppDeps): Router {
  const { engine } = deps;
  const router = Router();

  router.get('/meta', (_req, res) => {
    const { reference } = engine.repos(); // fetched per request: reload swaps the repos
    const data: MetaDto = {
      channels: CHANNELS.map((key) => ({ key, label: CHANNEL_LABELS[key] })),
      campaigns: reference.campaigns().map((c) => ({
        campaignId: c.campaignId, name: c.name, channel: c.channel, dailyBudgetUsd: c.dailyBudgetUsd,
      })),
      locations: reference.locations().map((l) => ({ locationId: l.locationId, name: l.name, timezone: l.timezone })),
      outcomes: [...OUTCOME_FILTER_VALUES],
      dataset: deps.dataset,
      dataQuality: { rowsRead: deps.dataQuality.rowsRead, rowsRejected: deps.dataQuality.rejected },
      replay: deps.replay,
    };
    res.json(envelope(engine, data));
  });

  // Shared by both metrics routes: validate, then load calls and build the context
  // from one snapshot so the numbers and the envelope agree.
  function withSelection(
    req: Request, res: Response,
    handle: (calls: CallDto[], sel: Selection, ctx: MetricsContext) => unknown,
    extra?: () => { name: string; reason: string }[],
  ): void {
    const snap = engine.snapshot();
    const parsed = parseSelectionQuery(req.query, { dataNow: snap.dataNow });
    const extraErrors = extra?.() ?? [];
    if (!parsed.ok || extraErrors.length > 0) {
      problem(res, 400, 'Invalid query parameters', undefined, [...(parsed.ok ? [] : parsed.invalidParams), ...extraErrors]);
      return;
    }
    const repos = engine.repos();
    const ctx: MetricsContext = {
      campaigns: repos.reference.campaigns(), tz: parsed.tz, dataNow: snap.dataNow, provisionalFrom: snap.provisionalFrom,
    };
    const calls = repos.calls.listStartedBetween(parsed.sel.from, parsed.sel.to);
    res.json(envelope(engine, handle(calls, parsed.sel, ctx)));
  }

  router.get('/metrics/outcomes-by-source', (req, res) => {
    withSelection(req, res, (calls, sel, ctx) => outcomesBySource(calls, sel, ctx));
  });

  router.get('/metrics/volume', (req, res) => {
    const interval = intervalSchema.safeParse(req.query['interval']);
    withSelection(
      req, res,
      (calls, sel, ctx) => volume(calls, sel, interval.success ? interval.data : 'day', ctx),
      () => (interval.success ? [] : [{ name: 'interval', reason: 'must be hour or day' }]),
    );
  });

  return router;
}
