import type { Envelope } from '../contracts/api.js';
import type { ReplayEngine } from '../replay/replay-engine.js';

// design §7.2: every response carries the time anchors and epoch it was computed at.
export function envelope<T>(engine: ReplayEngine, data: T): Envelope<T> {
  const s = engine.snapshot();
  return {
    meta: {
      asOf: s.asOf, dataNow: s.dataNow, replayEpoch: s.replayEpoch, seq: s.seq,
      provisionalFrom: s.provisionalFrom, replayState: s.state,
    },
    data,
  };
}
