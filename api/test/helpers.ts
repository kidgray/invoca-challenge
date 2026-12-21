import { loadDataset } from '../src/ingestion/csv.js';
import { createReplayEngine, type ReplayEngine } from '../src/replay/replay-engine.js';
import type { AppDeps } from '../src/http/app.js';

const START = '2026-09-01T14:30:00Z'; // leaves c_000001..c_000003 preloaded, the rest replayable
const SPEED = 60;

// Fixture-booted engine with a frozen real clock, so asOf never drifts during a test.
export function bootTestEngine(opts: { calls?: string } = {}): { engine: ReplayEngine; deps: AppDeps } {
  const dataset = loadDataset('test/fixtures', opts.calls ?? 'calls.basic.csv');
  const engine = createReplayEngine({
    dataset, start: new Date(START), speed: SPEED, provisionalHours: 72, realNow: () => 1_000_000,
  });
  engine.boot();
  const starts = dataset.rows.map((r) => r.startedAt).sort();
  const deps: AppDeps = {
    engine,
    dataQuality: { rowsRead: dataset.rowsRead, rejected: dataset.rejected },
    dataset: { firstCallAt: starts[0] ?? START, lastCallAt: starts[starts.length - 1] ?? START },
    replay: { start: START, speed: SPEED },
  };
  return { engine, deps };
}
