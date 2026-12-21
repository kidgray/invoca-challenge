import { inject, Injectable } from '@angular/core';
import type { ActivityPageDto, Envelope } from '@contracts/api.js';
import type { CallDto } from '@contracts/domain.js';
import type { ServerMessage } from '@contracts/messages.js';
import { matchesSelection, type Selection } from '@contracts/selection.js';
import { catchError, distinctUntilChanged, map, Observable, of, shareReplay, Subject, Subscription, switchMap } from 'rxjs';
import { ApiService } from './api.service';
import { DashboardDataService, type Loadable } from './dashboard-data.service';
import { type DashboardQuery, toApiParams } from './dashboard-query';
import { DashboardQueryService } from './dashboard-query.service';
import { applyMessage, applySnapshot, awaitSnapshot, FEED_LIMIT, type FeedState, initialFeed, revealsEarlierEntries } from './feed-reducer';
import { LiveStreamService } from './live-stream.service';

// A preset ends at the next local midnight after dataNow, which moves on while the replay runs (design §9.2),
// so live events are bounded only below; a custom range is fixed and bounds both ends.
const OPEN_END = '9999-12-31T00:00:00.000Z';

/** The live activity feed for the current filters: snapshot plus stream, without gaps or duplicates (design §6.3, §7.3). */
@Injectable({ providedIn: 'root' })
export class ActivityFeedService {
  private readonly api = inject(ApiService);
  private readonly live = inject(LiveStreamService);
  private readonly data = inject(DashboardDataService);
  private readonly queries = inject(DashboardQueryService);

  readonly feed$: Observable<Loadable<FeedState>> = this.queries.query$.pipe(
    // Any URL change re-emits the query, so equal queries are dropped before starting over.
    distinctUntilChanged((a, b) => JSON.stringify(a) === JSON.stringify(b)),
    switchMap((query) => this.feedFor(query)),
    distinctUntilChanged(sameView),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  private feedFor(query: DashboardQuery): Observable<Loadable<FeedState>> {
    return new Observable<Loadable<FeedState>>((subscriber) => {
      const params = toApiParams(query);
      let feed = initialFeed();
      let status: 'loading' | 'error' | 'loaded' = 'loading';
      // design §6.3 (epoch change): the epoch of the latest message or accepted snapshot. A snapshot from an
      // older epoch was computed before a reload and must never repaint the feed.
      let newestEpoch: number | null = null;
      // Replaced by each snapshot; unused until then, because events are only buffered before it.
      let matches: (call: CallDto) => boolean = () => false;

      const publish = (): void => subscriber.next(status === 'loaded' ? { state: 'loaded', value: feed } : { state: status });

      const requests = new Subject<void>();
      const refetch = (): void => {
        feed = awaitSnapshot(feed);
        if (status === 'error') status = 'loading';
        requests.next();
      };

      const onSnapshot = (page: Envelope<ActivityPageDto> | null): void => {
        if (page === null) {
          status = 'error';
        } else if (newestEpoch !== null && page.meta.replayEpoch < newestEpoch) {
          return;
        } else {
          newestEpoch = page.meta.replayEpoch;
          matches = matcherFor(query, page.data);
          // Buffered events are judged against the snapshot alone, before they are applied on top of it.
          const base = applySnapshot(initialFeed(), page, matches);
          const backfill = feed.buffered.some((m) => revealsEarlierEntries(base, m, matches));
          feed = applySnapshot(feed, page, matches);
          status = 'loaded';
          if (backfill) refetch();
        }
        publish();
      };

      const onMessage = (m: ServerMessage): void => {
        const epochChanged = feed.epoch !== null && m.replayEpoch !== feed.epoch;
        const backfill = revealsEarlierEntries(feed, m, matches);
        newestEpoch = m.replayEpoch;
        feed = applyMessage(feed, m, matches);
        if (epochChanged) status = 'loading';
        // design §6.3: a reload, an epoch mismatch or a snapshot resync needs a fresh snapshot;
        // a replay resync does not, because the missed events arrive on the socket. A backfill
        // (design §7.3) refetches quietly, keeping the entry just added on screen meanwhile.
        const resync = m.type === 'subscribed' && m.resync === 'snapshot';
        if (epochChanged || backfill || resync || m.type === 'replay.reloaded') refetch();
        publish();
      };

      const subscription = new Subscription();
      // design §6.3 step 1: listen first, so events that land while the snapshot loads are buffered.
      subscription.add(this.live.messages$.subscribe(onMessage));
      // switchMap: a newer request cancels one still in flight.
      subscription.add(
        requests
          .pipe(switchMap(() => this.api.activity(params, null, FEED_LIMIT).pipe(catchError(() => of(null)))))
          .subscribe(onSnapshot),
      );
      subscription.add(
        this.data.retry$.subscribe(() => {
          refetch();
          publish();
        }),
      );
      publish();
      refetch();
      return subscription;
    });
  }
}

function matcherFor(query: DashboardQuery, range: { from: string; to: string }): (call: CallDto) => boolean {
  const customRange = query.from !== null && query.to !== null;
  const sel: Selection = {
    from: range.from,
    to: customRange ? range.to : OPEN_END,
    sources: query.sources,
    outcomes: query.outcomes,
    q: query.q,
  };
  return (call) => matchesSelection(call, sel);
}

function sameView(a: Loadable<FeedState>, b: Loadable<FeedState>): boolean {
  if (a.state === 'loaded' && b.state === 'loaded') return a.value === b.value;
  return a.state === b.state;
}
