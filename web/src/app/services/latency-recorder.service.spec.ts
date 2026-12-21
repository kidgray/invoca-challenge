import { LatencyRecorder } from './latency-recorder.service';

const T0 = Date.parse('2026-12-20T00:00:00.000Z');
const iso = (ms: number) => new Date(T0 + ms).toISOString();

describe('LatencyRecorder', () => {
  let recorder: LatencyRecorder;

  beforeEach(() => {
    recorder = new LatencyRecorder();
  });

  it('has no p95 before any sample', () => {
    expect(recorder.p95()).toBeNull();
  });

  it('p95 of 100..2000 ms samples is in the top bucket', () => {
    for (let i = 1; i <= 20; i++) recorder.recordEmitted(1, i, iso(0));
    for (let i = 1; i <= 20; i++) recorder.recordRendered('feed', i, T0 + i * 100);
    const p95 = recorder.p95()!;
    expect(p95).toBeGreaterThanOrEqual(1900);
    expect(p95).toBeLessThanOrEqual(2000);
  });

  it('records each seq up to the high-water mark once per surface', () => {
    for (const seq of [1, 2, 3]) recorder.recordEmitted(1, seq, iso(0));
    recorder.recordRendered('feed', 2, T0 + 500);
    expect(recorder.p95('feed')).toBe(500);
    recorder.recordRendered('feed', 2, T0 + 9000);
    expect(recorder.p95('feed')).toBe(500);
    recorder.recordRendered('feed', 3, T0 + 700);
    expect(recorder.p95('feed')).toBe(700);
  });

  it('settles each surface separately, so the feed rendering first does not stop the table', () => {
    recorder.recordEmitted(1, 1, iso(0));
    recorder.recordRendered('feed', 1, T0 + 100);
    recorder.recordRendered('table', 1, T0 + 900);
    expect(recorder.p95('feed')).toBe(100);
    expect(recorder.p95('table')).toBe(900);
  });

  it('clears pending events when the epoch changes', () => {
    recorder.recordEmitted(1, 1, iso(0));
    recorder.recordEmitted(2, 1, iso(1000));
    expect(recorder.pendingCount).toBe(1);
    recorder.recordRendered('feed', 1, T0 + 1200);
    expect(recorder.p95('feed')).toBe(200);
  });

  it('drops the oldest pending events beyond 1000', () => {
    for (let i = 1; i <= 1005; i++) recorder.recordEmitted(1, i, iso(0));
    expect(recorder.pendingCount).toBe(1000);
    recorder.recordRendered('feed', 5, T0 + 10);
    expect(recorder.p95('feed')).toBeNull(); // seqs 1..5 were dropped
  });

  it('keeps only the last 500 samples', () => {
    recorder.recordEmitted(1, 1, iso(0));
    recorder.recordRendered('feed', 1, T0 + 99_999);
    for (let i = 2; i <= 501; i++) {
      recorder.recordEmitted(1, i, iso(0));
      recorder.recordRendered('feed', i, T0 + 10);
    }
    expect(recorder.p95()).toBe(10);
  });
});
