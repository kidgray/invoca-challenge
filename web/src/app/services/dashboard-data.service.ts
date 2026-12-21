import { inject, Injectable } from '@angular/core';
import type { Envelope, MetaDto, OutcomesBySourceDto } from '@contracts/api.js';
import { catchError, combineLatest, distinctUntilChanged, map, merge, Observable, of, shareReplay, skip, startWith, Subject, switchMap, withLatestFrom } from 'rxjs';
import { ApiService } from './api.service';
import { DashboardQueryService } from './dashboard-query.service';
import { toApiParams } from './dashboard-query';

export type Loadable<T> = { state: 'loading' } | { state: 'error' } | { state: 'loaded'; value: T };

// Fetches the data behind the dashboard widgets (design §2.1).
@Injectable({ providedIn: 'root' })
export class DashboardDataService {
  private readonly api = inject(ApiService);
  private readonly queries = inject(DashboardQueryService);
  private readonly retrySubject = new Subject<void>();

  /** Live triggers push here; a refresh reloads quietly, keeping the last value on screen. */
  readonly refresh$ = new Subject<void>();
  readonly retry$: Observable<void> = this.retrySubject.asObservable();

  readonly meta$: Observable<Loadable<Envelope<MetaDto>>> = this.retry$.pipe(
    startWith(undefined),
    switchMap(() => load(this.api.meta())),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  // Any URL change re-emits the query, so equal queries are dropped before fetching.
  private readonly distinctQuery$ = this.queries.query$.pipe(
    distinctUntilChanged((a, b) => JSON.stringify(a) === JSON.stringify(b)),
  );

  // First load, query changes and retries show loading; a refresh reloads the current query quietly.
  readonly outcomes$: Observable<Loadable<Envelope<OutcomesBySourceDto>>> = merge(
    combineLatest([this.distinctQuery$, this.retry$.pipe(startWith(undefined))]).pipe(
      map(([query]) => ({ query, quiet: false })),
    ),
    this.refresh$.pipe(
      withLatestFrom(this.distinctQuery$),
      map(([, query]) => ({ query, quiet: true })),
    ),
  ).pipe(
    switchMap(({ query, quiet }) => {
      const result$ = load(this.api.outcomesBySource(toApiParams(query)));
      return quiet ? result$.pipe(skip(1)) : result$;
    }),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  retry(): void {
    this.retrySubject.next();
  }
}

function load<T>(source$: Observable<T>): Observable<Loadable<T>> {
  return source$.pipe(
    map((value): Loadable<T> => ({ state: 'loaded', value })),
    // A failed quiet refresh also shows the error state: with the API down, stale data must not look current.
    catchError(() => of<Loadable<T>>({ state: 'error' })),
    startWith<Loadable<T>>({ state: 'loading' }),
  );
}
