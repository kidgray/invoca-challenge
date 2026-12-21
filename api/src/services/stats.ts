import type { RateDto } from '../contracts/api.js';

// design §10.3: rates with n below 30 are flagged so the UI can label them as low sample.
export const LOW_SAMPLE_N = 30;

// design §10.3: z for a two-sided 95% interval.
const Z_95 = 1.959964;

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

// design §10.3: Wilson score interval. Unlike the normal approximation it stays inside [0, 1]
// and gives sensible bounds for small n and for proportions near 0 or 1.
export function wilson(successes: number, n: number, z: number = Z_95): { low: number; high: number } | null {
  if (n === 0) return null;
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  // The bounds are exactly 0 and 1 at p = 0 and p = 1, but floating point can land just
  // inside them (e.g. 0.9999999999999999), so those endpoints are set directly.
  return {
    low: successes === 0 ? 0 : clamp01(center - half),
    high: successes === n ? 1 : clamp01(center + half),
  };
}

// design §10.3: a rate over n = 0 has no value. Returning null lets the UI show an em dash
// instead of NaN% or Infinity.
export function buildRate(successes: number, n: number, provisional: boolean): RateDto {
  const interval = wilson(successes, n);
  return {
    value: n === 0 ? null : successes / n,
    n,
    ciLow: interval?.low ?? null,
    ciHigh: interval?.high ?? null,
    lowSample: n < LOW_SAMPLE_N,
    provisional,
  };
}
