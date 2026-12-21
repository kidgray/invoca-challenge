import type { CallDto, ChangeKind } from './domain.js';

export type ClientMessage = { type: 'subscribe'; v: 1; replayEpoch: number | null; lastSeq: number | null };

type Common = { v: 1; replayEpoch: number; emittedAt: string; asOf: string; dataNow: string };

export type ServerMessage =
  | (Common & { type: 'subscribed'; resync: 'replay' | 'snapshot'; replayState: 'replaying' | 'finished' })
  | (Common & { type: 'call.upserted'; seq: number; change: Exclude<ChangeKind, 'unchanged'>; call: CallDto })
  | (Common & { type: 'clock.tick' })
  | (Common & { type: 'replay.finished' })
  | (Common & { type: 'replay.reloaded' });
