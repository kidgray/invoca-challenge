import { Injectable } from '@angular/core';

export type RenderSurface = 'feed' | 'table' | 'chart';

const MAX_SAMPLES = 500;
const MAX_PENDING = 1000;

interface Pending {
  emittedAtMs: number;
  /** Surfaces that already recorded a sample for this event. */
  settled: Set<RenderSurface>;
}

// design §5.1: freshness is measured from the server's emission to the moment a surface shows it.
// Each surface settles its own sample per event, so one surface rendering first does not hide the others.
@Injectable({ providedIn: 'root' })
export class LatencyRecorder {
  // Keyed by (epoch, seq); a Map iterates in insertion order, which is what the bound relies on.
  private readonly pending = new Map<string, Pending>();
  private epoch: number | null = null;
  private samples: { surface: RenderSurface; ms: number }[] = [];

  recordEmitted(epoch: number, seq: number, emittedAt: string): void {
    if (epoch !== this.epoch) {
      // A reload or restart renumbers events; what was pending can never render.
      this.pending.clear();
      this.epoch = epoch;
    }
    this.pending.set(`${epoch}:${seq}`, { emittedAtMs: Date.parse(emittedAt), settled: new Set() });
    // Events that never render (filtered out, no chart yet) must not accumulate.
    while (this.pending.size > MAX_PENDING) this.pending.delete(this.pending.keys().next().value!);
  }

  recordRendered(surface: RenderSurface, highWaterSeq: number, renderedAtMs: number = Date.now()): void {
    for (const [key, p] of this.pending) {
      const seq = Number(key.slice(key.indexOf(':') + 1));
      if (seq > highWaterSeq || p.settled.has(surface)) continue;
      p.settled.add(surface);
      this.samples.push({ surface, ms: renderedAtMs - p.emittedAtMs });
    }
    if (this.samples.length > MAX_SAMPLES) this.samples = this.samples.slice(-MAX_SAMPLES);
  }

  /** Nearest-rank 95th percentile in ms over the last 500 samples (of one surface if given), or null before the first. */
  p95(surface?: RenderSurface): number | null {
    const ms = this.samples.filter((s) => surface === undefined || s.surface === surface).map((s) => s.ms).sort((a, b) => a - b);
    return ms.length === 0 ? null : ms[Math.ceil(0.95 * ms.length) - 1]!;
  }

  /** Number of events still waiting for a render; exposed so tests can pin the bound. */
  get pendingCount(): number {
    return this.pending.size;
  }
}
