import { inject, Injectable, InjectionToken } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { BehaviorSubject, map, Observable, shareReplay } from 'rxjs';
import { DashboardQuery, parseDashboardQuery, toQueryParams } from './dashboard-query';

export const BROWSER_TZ = new InjectionToken<string>('BROWSER_TZ', {
  providedIn: 'root',
  factory: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
});

// The URL is the single source of truth for filters (shareable, reload-safe state).
@Injectable({ providedIn: 'root' })
export class DashboardQueryService {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly browserTz = inject(BROWSER_TZ);
  private readonly latest$ = new BehaviorSubject<DashboardQuery>(parseDashboardQuery(this.route.snapshot.queryParamMap, this.browserTz));

  readonly query$: Observable<DashboardQuery> = this.route.queryParamMap.pipe(
    map((p) => parseDashboardQuery(p, this.browserTz)),
    shareReplay({ bufferSize: 1, refCount: false }),
  );

  constructor() {
    this.query$.subscribe((q) => this.latest$.next(q));
  }

  update(changes: Partial<DashboardQuery>, replaceUrl = false): void {
    const next = { ...this.latest$.value, ...changes };
    // Optimistic, so back-to-back updates before navigation settles still merge.
    this.latest$.next(next);
    void this.router.navigate([], { relativeTo: this.route, queryParams: toQueryParams(next, this.browserTz), replaceUrl });
  }

  reset(): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: {} });
  }
}
