import { describe, expect, it } from 'vitest';
import { LOW_SAMPLE_N, buildRate, wilson } from './stats.js';

describe('wilson', () => {
  it('matches the hand-verified 5 of 20 interval', () => {
    const interval = wilson(5, 20);
    expect(interval).not.toBeNull();
    expect(interval!.low).toBeCloseTo(0.1119, 4);
    expect(interval!.high).toBeCloseTo(0.4687, 4);
  });

  it('clamps the lower bound to 0 when there are no successes', () => {
    expect(wilson(0, 10)!.low).toBe(0);
  });

  it('clamps the upper bound to 1 when every trial succeeds', () => {
    expect(wilson(10, 10)!.high).toBe(1);
  });

  it('returns null when n is 0', () => {
    expect(wilson(0, 0)).toBeNull();
  });
});

describe('buildRate', () => {
  it('reports null value and interval with low-sample flag when n is 0', () => {
    expect(buildRate(0, 0, false)).toEqual({
      value: null,
      n: 0,
      ciLow: null,
      ciHigh: null,
      lowSample: true,
      provisional: false,
    });
  });

  it('is not low-sample at n = 112 with 28 successes', () => {
    expect(buildRate(28, 112, true).lowSample).toBe(false);
  });

  it('flags n just below the threshold as low-sample', () => {
    expect(LOW_SAMPLE_N).toBe(30);
    expect(buildRate(1, LOW_SAMPLE_N - 1, false).lowSample).toBe(true);
    expect(buildRate(1, LOW_SAMPLE_N, false).lowSample).toBe(false);
  });

  it('computes value and interval from successes and n', () => {
    const rate = buildRate(5, 20, true);
    expect(rate.value).toBeCloseTo(0.25, 10);
    expect(rate.ciLow).toBeCloseTo(0.1119, 4);
    expect(rate.ciHigh).toBeCloseTo(0.4687, 4);
    expect(rate.n).toBe(20);
    expect(rate.provisional).toBe(true);
  });
});
