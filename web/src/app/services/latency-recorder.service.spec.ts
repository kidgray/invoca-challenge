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
    for (let i = 1; i <= 20; i++) recorder.recordEmitted(i, iso(0));
    // Seq i renders i * 100 ms after it was emitted.
    for (let i = 1; i <= 20; i++) recorder.recordRendered(i, T0 + i * 100);
    const p95 = recorder.p95()!;
    expect(p95).toBeGreaterThanOrEqual(1900);
    expect(p95).toBeLessThanOrEqual(2000);
  });

  it('records every pending seq up to the high-water mark once, and forgets them', () => {
    recorder.recordEmitted(1, iso(0));
    recorder.recordEmitted(2, iso(0));
    recorder.recordEmitted(3, iso(0));
    recorder.recordRendered(2, T0 + 500);
    expect(recorder.p95()).toBe(500);
    recorder.recordRendered(2, T0 + 9000); // nothing left at or below seq 2
    expect(recorder.p95()).toBe(500);
    recorder.recordRendered(3, T0 + 700);
    expect(recorder.p95()).toBe(700);
  });

  it('keeps only the last 500 samples', () => {
    recorder.recordEmitted(1, iso(0));
    recorder.recordRendered(1, T0 + 99_999);
    for (let i = 2; i <= 501; i++) {
      recorder.recordEmitted(i, iso(0));
      recorder.recordRendered(i, T0 + 10);
    }
    expect(recorder.p95()).toBe(10);
  });
});
