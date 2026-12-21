import { describe, expect, it } from 'vitest';
import type { CallDto } from '../contracts/domain.js';
import type { Selection } from '../contracts/selection.js';
import type { CallRow } from '../ingestion/row-schema.js';
import type { ActivityEvent } from '../repositories/events-repo.js';
import { collectActivity, type ActivitySource } from './activity.js';

const sel: Selection = { from: '2026-01-01T00:00:00Z', to: '2027-01-01T00:00:00Z', sources: [], outcomes: [], q: '' };
const organic: Selection = { ...sel, sources: ['organic'] };

// Seqs 10..1 (newest first); odd seqs are organic calls, even seqs paid_search.
const events: ActivityEvent[] = Array.from({ length: 10 }, (_, i) => {
  const seq = 10 - i;
  const payload = { callId: `c${seq}`, channel: seq % 2 ? 'organic' : 'paid_search' } as unknown as CallRow;
  return { seq, change: 'created', at: '2026-05-01T00:00:00Z', payload };
});

function source(log: ActivityEvent[] = events): ActivitySource & { reads: number } {
  const s = {
    reads: 0,
    activity(before: number | null, limit: number): ActivityEvent[] {
      s.reads += 1;
      return log.filter((e) => before === null || e.seq < before).slice(0, limit);
    },
    currentCall: (callId: string) => log.find((e) => e.payload.callId === callId)?.payload,
    toDto: (row: CallRow): CallDto => ({
      callId: row.callId, channel: row.channel, startedAt: '2026-05-01T00:00:00Z', campaignId: null, campaignName: null,
      locationName: 'x', trackingNumber: 't',
    } as unknown as CallDto),
  };
  return s;
}
const seqs = (p: { entries: { seq: number }[] }): number[] => p.entries.map((e) => e.seq);

describe('collectActivity', () => {
  it('collects matches that span several batches', () => {
    const s = source();
    const page = collectActivity(s, organic, null, 4, 3);
    expect(seqs(page)).toEqual([9, 7, 5, 3]);
    expect(s.reads).toBeGreaterThan(1);
    expect(page.nextCursor).toBe(3);
  });

  it('skips whole batches when the filter is selective', () => {
    const only1 = { ...sel, q: 'c1' }; // matches c1 and c10
    const page = collectActivity(source(), only1, null, 1, 2);
    expect(seqs(page)).toEqual([10]);
    const rest = collectActivity(source(), only1, 10, 5, 2);
    expect(seqs(rest)).toEqual([1]);
    expect(rest.nextCursor).toBeNull();
  });

  it('keeps the cursor when the limit is met exactly at a full batch boundary', () => {
    // batch 5 returns seqs 10..6; limit 5 matched on its last row, and seqs 5..1 remain.
    const page = collectActivity(source(), sel, null, 5, 5);
    expect(seqs(page)).toEqual([10, 9, 8, 7, 6]);
    expect(page.nextCursor).toBe(6);
  });

  it('keeps the cursor when the limit is met mid-batch', () => {
    const page = collectActivity(source(), sel, null, 2, 5);
    expect(page.nextCursor).toBe(9);
  });

  it('returns a null cursor when the log is exhausted, including when the limit equals what is left', () => {
    expect(collectActivity(source(), sel, null, 10, 3).nextCursor).toBeNull();
    expect(collectActivity(source(), sel, null, 20, 3).nextCursor).toBeNull();
    const tail = collectActivity(source(), sel, 4, 5, 3);
    expect(seqs(tail)).toEqual([3, 2, 1]);
    expect(tail.nextCursor).toBeNull();
  });

  it('may offer a cursor when the limit fills the last full batch exactly, and the next page is then empty', () => {
    const tail = collectActivity(source(), sel, 4, 3, 3);
    expect(seqs(tail)).toEqual([3, 2, 1]);
    expect(tail.nextCursor).toBe(1);
    const next = collectActivity(source(), sel, tail.nextCursor, 3, 3);
    expect(next).toEqual({ entries: [], nextCursor: null });
  });

  it('treats before as exclusive', () => {
    expect(seqs(collectActivity(source(), sel, 7, 2, 3))).toEqual([6, 5]);
  });

  it('skips unchanged events and calls that no longer exist', () => {
    const log = events.map((e) => (e.seq === 9 ? { ...e, change: 'unchanged' as const } : e));
    const s = source(log);
    s.currentCall = (id) => (id === 'c8' ? undefined : log.find((e) => e.payload.callId === id)?.payload);
    expect(seqs(collectActivity(s, sel, null, 3, 2))).toEqual([10, 7, 6]);
  });
});
