import { Injectable } from '@angular/core';

const MAX_SAMPLES = 500;

// design §5.1: freshness is measured from the server's emission to the moment the view shows it.
// Seqs are recorded as pending when emitted and settled when a render reaches their high-water mark.
@Injectable({ providedIn: 'root' })
export class LatencyRecorder {
  private readonly pending = new Map<number, number>();
  private samples: number[] = [];

  recordEmitted(seq: number, emittedAt: string): void {
    this.pending.set(seq, Date.parse(emittedAt));
  }

  recordRendered(highWaterSeq: number, renderedAtMs: number = Date.now()): void {
    for (const [seq, emittedAtMs] of this.pending) {
      if (seq > highWaterSeq) continue;
      this.pending.delete(seq);
      this.samples.push(renderedAtMs - emittedAtMs);
    }
    if (this.samples.length > MAX_SAMPLES) this.samples = this.samples.slice(-MAX_SAMPLES);
  }

  /** Nearest-rank 95th percentile in ms over the last 500 samples, or null before the first. */
  p95(): number | null {
    if (this.samples.length === 0) return null;
    const sorted = [...this.samples].sort((a, b) => a - b);
    return sorted[Math.ceil(0.95 * sorted.length) - 1]!;
  }
}
