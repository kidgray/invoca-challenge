import { BreakpointObserver } from '@angular/cdk/layout';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, of } from 'rxjs';
import { DashboardDataService, Loadable } from '../../services/dashboard-data.service';
import { dto, paidSearch } from '../../components/source-table/testing';
import { DashboardPage } from './dashboard-page';

describe('DashboardPage', () => {
  const outcomes$ = new BehaviorSubject<Loadable<unknown>>({ state: 'loading' });
  const retry = vi.fn();
  const matches$ = new BehaviorSubject({ matches: true });

  async function render() {
    TestBed.configureTestingModule({
      providers: [
        { provide: DashboardDataService, useValue: { outcomes$, meta$: of({ state: 'loading' }), retry } },
        { provide: BreakpointObserver, useValue: { observe: () => matches$ } },
      ],
    });
    const fixture = TestBed.createComponent(DashboardPage);
    await fixture.whenStable();
    return fixture;
  }

  beforeEach(() => {
    outcomes$.next({ state: 'loading' });
    matches$.next({ matches: true });
    retry.mockClear();
  });

  it('renders the page heading', async () => {
    const el: HTMLElement = (await render()).nativeElement;
    expect(el.querySelector('h1')?.textContent).toContain('Call insights dashboard');
  });

  it('renders the sticky top bar with a search landmark and a main landmark', async () => {
    const el: HTMLElement = (await render()).nativeElement;
    expect(el.querySelector('.top-bar [role="search"]')).not.toBeNull();
    expect(el.querySelector('main')).not.toBeNull();
    expect(el.querySelector<HTMLInputElement>('input[type="search"]')?.disabled).toBe(true);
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
    outcomes$.next({ state: 'loaded', value: { data: dto([paidSearch]) } });
    const el: HTMLElement = (await render()).nativeElement;
    expect(el.querySelector('app-kpi-header')).not.toBeNull();
    expect(el.querySelectorAll('app-source-table tr.mat-mdc-row').length).toBe(1);
    expect(el.querySelector('[aria-busy="true"]')).toBeNull();
  });
});
