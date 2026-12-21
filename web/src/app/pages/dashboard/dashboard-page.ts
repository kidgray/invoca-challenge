import { BreakpointObserver } from '@angular/cdk/layout';
import { AsyncPipe } from '@angular/common';
import { Component, DestroyRef, inject, isDevMode } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import type { Envelope, VolumeDto } from '@contracts/api.js';
import { BehaviorSubject, filter, finalize, interval, map, scan, tap } from 'rxjs';
import { ActivityFeed } from '../../components/activity-feed/activity-feed';
import { ReplayControl } from '../../components/replay-control/replay-control';
import { KpiHeader } from '../../components/kpi-header/kpi-header';
import { VolumeChart } from '../../components/volume-chart/volume-chart';
import { SourceTable } from '../../components/source-table/source-table';
import { ActivityFeedService } from '../../services/activity-feed.service';
import { ApiService } from '../../services/api.service';
import { DashboardDataService } from '../../services/dashboard-data.service';
import { DashboardQueryService } from '../../services/dashboard-query.service';
import { LatencyRecorder } from '../../services/latency-recorder.service';
import { LiveStreamService } from '../../services/live-stream.service';

const LATENCY_LOG_MS = 30_000;

@Component({
  selector: 'app-dashboard-page',
  imports: [AsyncPipe, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, KpiHeader, SourceTable, VolumeChart, ActivityFeed, ReplayControl],
  templateUrl: './dashboard-page.html',
  styleUrl: './dashboard-page.scss',
})
export class DashboardPage {
  protected readonly data = inject(DashboardDataService);
  private readonly api = inject(ApiService);
  private readonly snackBar = inject(MatSnackBar);
  protected readonly latency = inject(LatencyRecorder);

  // Rendering is recorded as the view's data arrives: the async pipe paints in the same turn.
  protected readonly outcomes$ = this.data.outcomes$.pipe(
    tap((o) => {
      if (o.state === 'loaded') this.latency.recordRendered('table', o.value.meta.seq);
    }),
  );
  // The chart stays mounted across reloads (keeping its table/chart view): the last loaded value stays up while a
  // new load is in flight. An error clears it, as stale numbers must not look current.
  protected readonly volume$ = this.data.volume$.pipe(
    scan(
      (prev, v) => ({
        last: v.state === 'loaded' ? v.value : v.state === 'loading' ? prev.last : null,
        busy: v.state === 'loading',
      }),
      { last: null as Envelope<VolumeDto> | null, busy: false },
    ),
  );
  protected readonly feed$ = inject(ActivityFeedService).feed$;
  protected readonly replayMeta$ = this.data.replayMeta$;
  protected readonly speed$ = this.data.meta$.pipe(map((m) => (m.state === 'loaded' ? m.value.data.replay.speed : 60)));
  protected readonly tz$ = inject(DashboardQueryService).query$.pipe(map((q) => q.tz));
  protected readonly connection$ = inject(LiveStreamService).status$;
  protected readonly busy$ = new BehaviorSubject<boolean>(false);

  constructor() {
    if (isDevMode()) {
      // design §5.1: the README reports the observed p95 against both targets.
      interval(LATENCY_LOG_MS)
        .pipe(
          map(() => this.latency.p95()),
          filter((p95) => p95 !== null),
          takeUntilDestroyed(inject(DestroyRef)),
        )
        .subscribe((p95) => console.log(`latency p95 ${Math.round(p95)} ms (targets 1000 / 200)`));
    }
  }

  protected reload(): void {
    // A second click can land before change detection has disabled the button.
    if (this.busy$.value) return;
    this.busy$.next(true);
    this.api
      .reload()
      .pipe(finalize(() => this.busy$.next(false)))
      .subscribe({
        next: () => this.snackBar.open('Replay restarted', undefined, { duration: 3000 }),
        error: () => this.snackBar.open('Reload failed', undefined, { duration: 3000 }),
      });
  }

  // design §2.1: the filter sidebar exists only from 1024 px; below that it becomes a drawer.
  protected readonly isDesktop$ = inject(BreakpointObserver)
    .observe('(min-width: 1024px)')
    .pipe(map((state) => state.matches));
}
