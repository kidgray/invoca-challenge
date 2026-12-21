import { describe, expect, it } from 'vitest';
import { createLogThrottle } from './log-throttle.js';

describe('log throttle', () => {
  it('lets the first failure through, then one per interval with the suppressed count', () => {
    let now = 1_000;
    const t = createLogThrottle(10_000, () => now);
    expect(t.attempt()).toEqual({ log: true, suppressed: 0 });
    now += 100; expect(t.attempt()).toEqual({ log: false, suppressed: 0 });
    now += 100; expect(t.attempt()).toEqual({ log: false, suppressed: 0 });
    now += 9_800; expect(t.attempt()).toEqual({ log: true, suppressed: 2 });
    now += 5_000; expect(t.attempt()).toEqual({ log: false, suppressed: 0 });
    now += 5_000; expect(t.attempt()).toEqual({ log: true, suppressed: 1 });
  });

  it('starts over with a clean count after a quiet interval', () => {
    let now = 0;
    const t = createLogThrottle(10_000, () => now);
    t.attempt();
    now += 60_000;
    expect(t.attempt()).toEqual({ log: true, suppressed: 0 });
  });

  it('flush returns the errors swallowed since the last logged one, once, so a burst that ends is still counted', () => {
    let now = 0;
    const t = createLogThrottle(10_000, () => now);
    expect(t.flush()).toBe(0);
    t.attempt();
    now += 100; t.attempt();
    now += 100; t.attempt();
    expect(t.flush()).toBe(2);
    expect(t.flush()).toBe(0);
    now += 100; t.attempt(); // the count restarts after a flush
    expect(t.flush()).toBe(1);
  });
});
