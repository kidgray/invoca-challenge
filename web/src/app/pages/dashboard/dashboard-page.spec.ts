import { BreakpointObserver } from '@angular/cdk/layout';
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideRouter, Router } from '@angular/router';
import { OverlayContainer } from '@angular/cdk/overlay';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { ActivityFeedService } from '../../services/activity-feed.service';
import { ApiService } from '../../services/api.service';
import { BROWSER_TZ } from '../../services/dashboard-query.service';
import { LiveStreamService } from '../../services/live-stream.service';
import { DashboardDataService, Loadable } from '../../services/dashboard-data.service';
import { dto, paidSearch } from '../../components/source-table/testing';
import { LatencyRecorder } from '../../services/latency-recorder.service';
import { VolumeChart } from '../../components/volume-chart/volume-chart';
import { DashboardPage } from './dashboard-page';

// The test DOM has no canvas; the chart component has its own spec.
@Component({ selector: 'app-volume-chart', template: '' })
class VolumeChartStub {
  @Input() volume: unknown;
  @Input() interval: unknown;
  @Output() intervalChange = new EventEmitter<'hour' | 'day'>();
  @Output() rendered = new EventEmitter<void>();
}

describe('DashboardPage', () => {
  const outcomes$ = new BehaviorSubject<Loadable<unknown>>({ state: 'loading' });
  const volume$ = new BehaviorSubject<Loadable<unknown>>({ state: 'loading' });
  const interval$ = new BehaviorSubject<'hour' | 'day'>('day');
  const retry = vi.fn();
  const matches$ = new BehaviorSubject({ matches: true });
  const feed$ = new BehaviorSubject<Loadable<unknown>>({ state: 'loading' });
  const open = vi.fn();
  const reload = vi.fn();
  const replayMeta$ = new BehaviorSubject<unknown>(null);
  const meta$ = new BehaviorSubject<Loadable<unknown>>({ state: 'loading' });

  async function render() {
    TestBed.configureTestingModule({
      providers: [
        { provide: DashboardDataService, useValue: { outcomes$, volume$, interval$, meta$, replayMeta$, retry } },
        { provide: ActivityFeedService, useValue: { feed$ } },
        { provide: ApiService, useValue: { reload } },
        { provide: MatSnackBar, useValue: { open } },
        { provide: LiveStreamService, useValue: { status$: of('live') } },
        { provide: BROWSER_TZ, useValue: 'America/New_York' },
        provideRouter([]),
        { provide: BreakpointObserver, useValue: { observe: () => matches$ } },
      ],
    });
    TestBed.overrideComponent(DashboardPage, { remove: { imports: [VolumeChart] }, add: { imports: [VolumeChartStub] } });
    const fixture = TestBed.createComponent(DashboardPage);
    await fixture.whenStable();
    return fixture;
  }

  beforeEach(() => {
    outcomes$.next({ state: 'loading' });
    meta$.next({ state: 'loading' });
    matches$.next({ matches: true });
    retry.mockClear();
    open.mockClear();
    reload.mockReset();
    feed$.next({ state: 'loading' });
    volume$.next({ state: 'loading' });
    interval$.next('day');
    replayMeta$.next(null);
  });

  const meta = { asOf: '2026-10-29T18:03:00.000Z', dataNow: '2026-10-29T18:03:00.000Z', replayEpoch: 1, seq: 1, provisionalFrom: '', replayState: 'replaying' };

  it('renders the page heading', async () => {
    const el: HTMLElement = (await render()).nativeElement;
    expect(el.querySelector('h1')?.textContent).toContain('Call insights dashboard');
  });

  it('renders the sticky top bar with a search landmark and a main landmark', async () => {
    const el: HTMLElement = (await render()).nativeElement;
    expect(el.querySelector('.top-bar [role="search"]')).not.toBeNull();
    expect(el.querySelector('main')).not.toBeNull();
    expect(el.querySelector<HTMLInputElement>('input[type="search"]')?.disabled).toBe(false);
  });

  it('shows the filters sidebar only on desktop', async () => {
    const fixture = await render();
    expect(fixture.nativeElement.querySelector('aside h2')?.textContent).toContain('Filters');
    matches$.next({ matches: false });
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('aside')).toBeNull();
  });

  it('shows a busy placeholder while loading', async () => {
    const el: HTMLElement = (await render()).nativeElement;
    expect(el.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('shows an error with Retry when the data fails to load', async () => {
    outcomes$.next({ state: 'error' });
    const el: HTMLElement = (await render()).nativeElement;
    const alert = el.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Couldn't load dashboard data");
    alert?.querySelector('button')?.click();
    expect(retry).toHaveBeenCalled();
  });

  it('renders the KPI header and the source table once loaded', async () => {
    outcomes$.next({ state: 'loaded', value: { meta, data: dto([paidSearch]) } });
    feed$.next({ state: 'loaded', value: { entries: [], highWater: 0 } });
    const el: HTMLElement = (await render()).nativeElement;
    expect(el.querySelector('app-kpi-header')).not.toBeNull();
    expect(el.querySelectorAll('app-source-table tr.mat-mdc-row').length).toBe(1);
    expect(el.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('places the replay control in the top bar', async () => {
    replayMeta$.next(meta);
    const el: HTMLElement = (await render()).nativeElement;
    const control = el.querySelector('.top-bar app-replay-control');
    expect(control?.textContent).toContain('Replaying · as of Oct 29, 14:03 · 60×');
    expect(control?.textContent).toContain('Live');
  });

  it('shows the feed below the table once loaded', async () => {
    outcomes$.next({ state: 'loaded', value: { meta, data: dto([paidSearch]) } });
    feed$.next({ state: 'loaded', value: { entries: [], highWater: 0 } });
    const el: HTMLElement = (await render()).nativeElement;
    expect(el.querySelector('app-source-table + app-activity-feed')).not.toBeNull();
  });

  describe('volume chart', () => {
    const volumeMeta = { ...meta, seq: 42 };
    beforeEach(() => {
      outcomes$.next({ state: 'loaded', value: { meta, data: dto([paidSearch]) } });
      feed$.next({ state: 'loaded', value: { entries: [], highWater: 0 } });
    });

    it('sits between the table and the feed once loaded', async () => {
      volume$.next({ state: 'loaded', value: { meta: volumeMeta, data: { buckets: [] } } });
      const el: HTMLElement = (await render()).nativeElement;
      expect(el.querySelector('app-source-table + app-volume-chart + app-activity-feed')).not.toBeNull();
    });

    it('renders no chart while the volume is not loaded', async () => {
      const el: HTMLElement = (await render()).nativeElement;
      expect(el.querySelector('app-volume-chart')).toBeNull();
    });

    it('records chart latency with the seq of the volume envelope shown', async () => {
      volume$.next({ state: 'loaded', value: { meta: volumeMeta, data: { buckets: [] } } });
      const fixture = await render();
      const spy = vi.spyOn(TestBed.inject(LatencyRecorder), 'recordRendered');
      fixture.debugElement.query((d) => d.name === 'app-volume-chart').componentInstance.rendered.emit();
      expect(spy).toHaveBeenCalledWith('chart', 42);
    });

    it('keeps the chart mounted, marked busy, while a new volume loads', async () => {
      volume$.next({ state: 'loaded', value: { meta: volumeMeta, data: { buckets: [] } } });
      const fixture = await render();
      const chart = () => fixture.nativeElement.querySelector('app-volume-chart') as HTMLElement | null;
      const before = chart();
      volume$.next({ state: 'loading' });
      await fixture.whenStable();
      expect(chart()).toBe(before);
      expect(chart()?.getAttribute('aria-busy')).toBe('true');
      volume$.next({ state: 'loaded', value: { meta: volumeMeta, data: { buckets: [] } } });
      await fixture.whenStable();
      expect(chart()?.getAttribute('aria-busy')).toBe('false');
      volume$.next({ state: 'error' });
      await fixture.whenStable();
      expect(chart()).toBeNull();
    });

    it('pushes an interval change into the data service', async () => {
      volume$.next({ state: 'loaded', value: { meta: volumeMeta, data: { buckets: [] } } });
      const fixture = await render();
      fixture.debugElement.query((d) => d.name === 'app-volume-chart').componentInstance.intervalChange.emit('hour');
      expect(interval$.value).toBe('hour');
    });
  });

  it('does not send a second reload while one is in flight', async () => {
    reload.mockReturnValue(new Subject());
    const fixture = await render();
    const button = fixture.nativeElement.querySelector('app-replay-control button');
    button.click();
    fixture.componentInstance['reload']();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  describe('reload', () => {
    const click = async (fixture: Awaited<ReturnType<typeof render>>) => {
      fixture.nativeElement.querySelector('app-replay-control button').click();
      await fixture.whenStable();
    };

    it('disables the button while in flight, then confirms with a snack bar', async () => {
      const response = new Subject<{ replayEpoch: number }>();
      reload.mockReturnValue(response);
      const fixture = await render();
      await click(fixture);
      expect(fixture.nativeElement.querySelector('app-replay-control button').disabled).toBe(true);
      response.next({ replayEpoch: 2 });
      response.complete();
      await fixture.whenStable();
      expect(open).toHaveBeenCalledWith('Replay restarted', undefined, { duration: 3000 });
      expect(fixture.nativeElement.querySelector('app-replay-control button').disabled).toBe(false);
    });

    it('reports a failed reload and re-enables the button', async () => {
      reload.mockReturnValue(throwError(() => new Error('boom')));
      const fixture = await render();
      await click(fixture);
      expect(open).toHaveBeenCalledWith('Reload failed', undefined, { duration: 3000 });
      expect(fixture.nativeElement.querySelector('app-replay-control button').disabled).toBe(false);
    });
  });

  describe('search and filters', () => {
    const router = () => TestBed.inject(Router);
    const input = (f: Awaited<ReturnType<typeof render>>) => f.nativeElement.querySelector('input[type="search"]') as HTMLInputElement;
    const type = (f: Awaited<ReturnType<typeof render>>, text: string) => {
      const el = input(f);
      el.value = text;
      el.dispatchEvent(new Event('input'));
    };
    // Navigation and the dialog's close animation finish on real timers, a few turns after whenStable.
    const settle = async (f: Awaited<ReturnType<typeof render>>) => {
      for (let i = 0; i < 4; i++) {
        await f.whenStable();
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    const loaded = () => outcomes$.next({ state: 'loaded', value: { meta, data: dto([paidSearch]) } });

    // Only the RxJS timers and clock are faked: Angular's zoneless scheduler keeps its real timers.
    beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] }));
    afterEach(() => vi.useRealTimers());

    it('puts typed search text into the url only after 300 ms', async () => {
      const fixture = await render();
      type(fixture, ' northside ');
      vi.advanceTimersByTime(299);
      await settle(fixture);
      expect(router().url).toBe('/');
      vi.advanceTimersByTime(1);
      await settle(fixture);
      expect(router().url).toBe('/?q=northside');
    });

    it('replaces the history entry while typing', async () => {
      const fixture = await render();
      const navigate = vi.spyOn(router(), 'navigate');
      type(fixture, 'north');
      vi.advanceTimersByTime(300);
      expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({ replaceUrl: true }));
    });

    it('puts a q from the url into the field without navigating again', async () => {
      const fixture = await render();
      const navigate = vi.spyOn(router(), 'navigate');
      await router().navigateByUrl('/?q=paid');
      await settle(fixture);
      vi.advanceTimersByTime(1000);
      expect(input(fixture).value).toBe('paid');
      expect(navigate).not.toHaveBeenCalled();
    });

    it('lets a term be typed again after navigation cleared it', async () => {
      const fixture = await render();
      type(fixture, 'paid');
      vi.advanceTimersByTime(300);
      await settle(fixture);
      await router().navigateByUrl('/');
      await settle(fixture);
      expect(input(fixture).value).toBe('');
      type(fixture, 'paid');
      vi.advanceTimersByTime(300);
      await settle(fixture);
      expect(router().url).toBe('/?q=paid');
    });

    it('shows the clear button only when the field has text and empties the url q', async () => {
      const fixture = await render();
      const clear = () => fixture.nativeElement.querySelector('button[aria-label="Clear search"]') as HTMLButtonElement | null;
      expect(clear()).toBeNull();
      await router().navigateByUrl('/?q=paid');
      await settle(fixture);
      clear()!.click();
      vi.advanceTimersByTime(300);
      await settle(fixture);
      expect(input(fixture).value).toBe('');
      expect(router().url).toBe('/');
      expect(clear()).toBeNull();
    });

    it('shows the filters panel on desktop with the url state', async () => {
      const fixture = await render();
      await router().navigateByUrl('/?outcome=booked');
      await settle(fixture);
      expect(fixture.nativeElement.querySelector('aside app-filters-panel')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('.top-bar .filters-button')).toBeNull();
    });

    it('tells the KPI header when an outcome filter is active', async () => {
      loaded();
      const fixture = await render();
      const kpi = () => fixture.debugElement.query((d) => d.name === 'app-kpi-header').componentInstance;
      expect(kpi().outcomeFilterActive).toBe(false);
      await router().navigateByUrl('/?outcome=booked');
      await settle(fixture);
      expect(kpi().outcomeFilterActive).toBe(true);
    });

    it('Clear filters empties both the url and the field', async () => {
      outcomes$.next({ state: 'loaded', value: { meta, data: dto([]) } });
      const fixture = await render();
      await router().navigateByUrl('/?q=zzz&outcome=booked');
      await settle(fixture);
      expect(input(fixture).value).toBe('zzz');
      const button = [...(fixture.nativeElement as HTMLElement).querySelectorAll('app-source-table button')].find((b) => b.textContent?.includes('Clear filters')) as HTMLButtonElement;
      button.click();
      await settle(fixture);
      expect(router().url).toBe('/');
      expect(input(fixture).value).toBe('');
    });

    describe('below 1024 px', () => {
      const overlay = () => TestBed.inject(OverlayContainer).getContainerElement();
      const filtersButton = (f: Awaited<ReturnType<typeof render>>) => f.nativeElement.querySelector('.top-bar .filters-button') as HTMLButtonElement | null;
      const drawerButton = (label: string) => [...overlay().querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
      beforeEach(() => matches$.next({ matches: false }));
      afterEach(() => TestBed.inject(MatDialog).closeAll());

      it('replaces the sidebar with a Filters button showing the active count', async () => {
        const fixture = await render();
        expect(fixture.nativeElement.querySelector('aside')).toBeNull();
        expect(filtersButton(fixture)?.textContent?.trim()).toBe('tune Filters');
        await router().navigateByUrl('/?outcome=booked');
        await settle(fixture);
        expect(filtersButton(fixture)?.textContent).toContain('Filters (1)');
      });

      it('opens the drawer as a right-anchored full-height dialog and Apply navigates', async () => {
        const fixture = await render();
        filtersButton(fixture)!.click();
        await settle(fixture);
        const pane = overlay().querySelector('.filters-drawer') as HTMLElement;
        expect(pane).not.toBeNull();
        expect(pane.style.height).toBe('100%');
        const box = [...overlay().querySelectorAll('mat-checkbox')].find((c) => c.textContent?.trim() === 'Booked')!;
        box.querySelector('input')!.click();
        await settle(fixture);
        drawerButton('Apply').click();
        await settle(fixture);
        expect(router().url).toBe('/?outcome=booked');
        expect(overlay().querySelector('.filters-drawer')).toBeNull();
      });

      it('closing with the X returns undefined and does not navigate', async () => {
        const fixture = await render();
        const navigate = vi.spyOn(router(), 'navigate');
        filtersButton(fixture)!.click();
        await settle(fixture);
        (overlay().querySelector('button[aria-label="Close filters"]') as HTMLButtonElement).click();
        await settle(fixture);
        expect(overlay().querySelector('.filters-drawer')).toBeNull();
        expect(navigate).not.toHaveBeenCalled();
      });

      it('Escape closes the drawer without navigating', async () => {
        const fixture = await render();
        const navigate = vi.spyOn(router(), 'navigate');
        filtersButton(fixture)!.click();
        await settle(fixture);
        overlay().querySelector('.filters-drawer')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
        await settle(fixture);
        expect(overlay().querySelector('.filters-drawer')).toBeNull();
        expect(navigate).not.toHaveBeenCalled();
      });
    });
  });
});
