export interface SimClock { asOf(): Date; reset(): void }

/**
 * Simulated clock (design §3.1): asOf = start + (realNow() - realStart) * speed.
 * `realNow` is injected so tests (and the engine) never read the wall clock.
 */
export function createSimClock(start: Date, speed: number, realNow: () => number): SimClock {
  let realStart = realNow();
  return {
    asOf: () => new Date(start.getTime() + (realNow() - realStart) * speed),
    reset: () => { realStart = realNow(); },
  };
}
