/**
 * Rate limits a repeating failure so a persistent fault (the replay tick runs ten times a second)
 * can't flood the log. The first failure is logged at once; afterwards at most one per interval,
 * carrying the number of failures swallowed in between.
 */
export function createLogThrottle(intervalMs: number, now: () => number = Date.now) {
  let lastLoggedAt = Number.NEGATIVE_INFINITY;
  let suppressed = 0;
  return {
    attempt(): { log: boolean; suppressed: number } {
      const t = now();
      if (t - lastLoggedAt < intervalMs) { suppressed += 1; return { log: false, suppressed: 0 }; }
      const result = { log: true, suppressed };
      lastLoggedAt = t;
      suppressed = 0;
      return result;
    },
  };
}
