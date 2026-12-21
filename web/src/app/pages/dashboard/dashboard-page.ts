import { BreakpointObserver } from '@angular/cdk/layout';
import { AsyncPipe } from '@angular/common';
import { Component, DestroyRef, inject, isDevMode } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import type { Envelope, MetaDto, OutcomesBySourceDto } from '@contracts/api.js';
import {
  BehaviorSubject, debounceTime, filter, finalize, interval, map, merge, type OperatorFunction, scan, startWith, Subject, switchMap, tap, timer, withLatestFrom,
} from 'rxjs';
import { FiltersDrawer, type FiltersDrawerData } from '../../components/filters-drawer/filters-drawer';
import { FiltersPanel } from '../../components/filters-panel/filters-panel';
import { ActivityFeed } from '../../components/activity-feed/activity-feed';
import { ReplayControl } from '../../components/replay-control/replay-control';
import { KpiHeader } from '../../components/kpi-header/kpi-header';
import { VolumeChart } from '../../components/volume-chart/volume-chart';
import { WidgetState } from '../../components/widget-state/widget-state';
import { SourceTable } from '../../components/source-table/source-table';
import { ActivityFeedService } from '../../services/activity-feed.service';
import { ApiService } from '../../services/api.service';
import { DashboardDataService, type Loadable } from '../../services/dashboard-data.service';
import { activeFilterCount, type DashboardQuery } from '../../services/dashboard-query';
import { DashboardQueryService } from '../../services/dashboard-query.service';
import { LatencyRecorder } from '../../services/latency-recorder.service';
import { type ConnectionStatus, LiveStreamService } from '../../services/live-stream.service';

const LATENCY_LOG_MS = 30_000;
const SEARCH_DEBOUNCE_MS = 300;
// Cleared after a while so an identical announcement later (a second reload) is a change the screen reader hears.
const ANNOUNCEMENT_CLEAR_MS = 5000;
const CONNECTION_ANNOUNCEMENTS: Record<ConnectionStatus, string> = {
  live: 'Connection status: Live',
  reconnecting: 'Connection status: Reconnecting',
  offline: 'Connection status: Offline',
};

type OutcomesShown = Envelope<OutcomesBySourceDto> & { outcomeFilterActive: boolean };

interface Kept<T> { last: T | null; busy: boolean; state: Loadable<T>['state'] }

// An error clears the kept value, as stale numbers must not look current. `state` is what to show when there is
// no value to keep: the first load's skeleton, or the error.
function keepLast<T>(): OperatorFunction<Loadable<T>, Kept<T>> {
  return scan(
    (prev: Kept<T>, v: Loadable<T>): Kept<T> => ({
      last: v.state === 'loaded' ? v.value : v.state === 'loading' ? prev.last : null,
      busy: v.state === 'loading',
      state: v.state,
    }),
    { last: null, busy: false, state: 'loading' },
  );
}

@Component({
  selector: 'app-dashboard-page',
  imports: [AsyncPipe, ReactiveFormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, FiltersPanel, KpiHeader, SourceTable, VolumeChart, WidgetState, ActivityFeed, ReplayControl],
  templateUrl: './dashboard-page.html',
  styleUrl: './dashboard-page.scss',
})
export class DashboardPage {
  protected readonly data = inject(DashboardDataService);
  private readonly query = inject(DashboardQueryService);
  private readonly api = inject(ApiService);
  private readonly snackBar = inject(MatSnackBar);
  protected readonly latency = inject(LatencyRecorder);

  // Rendering is recorded as the view's data arrives: the async pipe paints in the same turn.
  // The KPI header, the table and the chart stay mounted across reloads, so the table keeps its expanded channels
  // and sort (design §10.4): the last loaded value stays up, marked busy, while a new load is in flight.
  // The outcome-filter flag is stamped on the value with the query it was loaded for, so the KPI header's
  // "Rates include all outcomes" note always describes the totals beside it, not a newer query still in flight (§4.3).
  protected readonly outcomes$ = this.data.outcomes$.pipe(
    tap((o) => {
      if (o.state === 'loaded') this.latency.recordRendered('table', o.value.meta.seq);
    }),
    // The current query is the one this value was loaded for because the loader's switchMap (DashboardDataService.liveLoader)
    // cancels an in-flight request when the query changes; a loader that let stale responses land would mislabel them.
    withLatestFrom(this.query.query$),
    map(([o, q]): Loadable<OutcomesShown> => (o.state === 'loaded' ? { state: 'loaded', value: { ...o.value, outcomeFilterActive: q.outcomes.length > 0 } } : o)),
    keepLast(),
  );
  protected readonly volume$ = this.data.volume$.pipe(keepLast());
  protected readonly feed$ = inject(ActivityFeedService).feed$;
  protected readonly replayMeta$ = this.data.replayMeta$;
  protected readonly speed$ = this.data.meta$.pipe(map((m) => (m.state === 'loaded' ? m.value.data.replay.speed : 60)));
  private readonly dialog = inject(MatDialog);
  protected readonly query$ = this.query.query$;
  protected readonly browserTz = this.query.browserTz;
  protected readonly activeFilterCount = activeFilterCount;
  protected readonly search = new FormControl('', { nonNullable: true });
  // The filter options (channels, campaigns, locations) come from /meta; null until it loads or if it fails.
  protected readonly filterMeta$ = this.data.meta$.pipe(map((m): MetaDto | null => (m.state === 'loaded' ? m.value.data : null)));
  protected readonly tz$ = this.query$.pipe(map((q) => q.tz));
  protected readonly connection$ = inject(LiveStreamService).status$;
  protected readonly busy$ = new BehaviorSubject<boolean>(false);

  // One polite live region for what is not otherwise announced (NFR-5, accessibility): connection changes and a restarted replay.
  // The first Live of the page is silent, as is a Reconnecting before it: only changes after that are news.
  private readonly replayAnnouncement$ = new Subject<string>();
  protected readonly announcement$ = merge(
    this.connection$.pipe(
      scan(
        (prev, status) => ({
          text: status === 'offline' || prev.loud ? CONNECTION_ANNOUNCEMENTS[status] : '',
          loud: prev.loud || status !== 'reconnecting',
        }),
        { text: '', loud: false },
      ),
      map((a) => a.text),
      filter((text) => text !== ''),
    ),
    this.replayAnnouncement$,
  ).pipe(switchMap((text) => timer(ANNOUNCEMENT_CLEAR_MS).pipe(map(() => ''), startWith(text))));

  constructor() {
    // URL → search box (back/forward and shared links). Silent, so it doesn't loop back into the URL.
    this.query$.pipe(takeUntilDestroyed()).subscribe((q) => {
      if (this.search.value.trim() !== q.q) this.search.setValue(q.q, { emitEvent: false });
    });

    // Search box → URL, 300 ms after typing stops (FR-4a). Typing replaces the history entry.
    // Compared with the URL's q rather than the previous emission, so retyping a term that was cleared
    // or changed silently by navigation still goes through.
    this.search.valueChanges
      .pipe(
        debounceTime(SEARCH_DEBOUNCE_MS),
        map((value) => value.trim()),
        withLatestFrom(this.query$),
        filter(([q, current]) => q !== current.q),
        takeUntilDestroyed(),
      )
      .subscribe(([q]) => this.query.update({ q }, true));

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
        next: () => {
          this.snackBar.open('Replay restarted', undefined, { duration: 3000 });
          this.replayAnnouncement$.next('Replay restarted');
        },
        error: () => this.snackBar.open('Reload failed', undefined, { duration: 3000 }),
      });
  }

  protected applyFilters(next: DashboardQuery): void {
    this.query.update(next);
  }

  protected openFilters(query: DashboardQuery, meta: MetaDto | null): void {
    this.dialog
      .open<FiltersDrawer, FiltersDrawerData, DashboardQuery>(FiltersDrawer, {
        data: { query, meta, browserTz: this.browserTz },
        position: { top: '0', right: '0' },
        width: 'min(360px, 100vw)',
        maxWidth: '100vw',
        height: '100%',
        maxHeight: '100vh',
        panelClass: 'filters-drawer',
      })
      .afterClosed()
      .pipe(filter((result) => result !== undefined))
      .subscribe((result) => this.applyFilters(result));
  }

  protected clearFilters(): void {
    this.search.setValue('', { emitEvent: false });
    this.query.reset();
  }

  // design §2.1: the filter sidebar exists only from 1024 px; below that it becomes a drawer.
  protected readonly isDesktop$ = inject(BreakpointObserver)
    .observe('(min-width: 1024px)')
    .pipe(map((state) => state.matches));
}
