import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { DashboardDataService, Loadable } from './dashboard-data.service';

const URL = '/api/v1/metrics/outcomes-by-source';

describe('DashboardDataService', () => {
  let service: DashboardDataService;
  let http: HttpTestingController;
  let emitted: Loadable<unknown>[];

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(DashboardDataService);
    http = TestBed.inject(HttpTestingController);
    emitted = [];
    service.outcomes$.subscribe((v) => emitted.push(v));
  });

  afterEach(() => http.verify());

  const flush = (body: object = { data: { totals: {} } }) =>
    http.expectOne((r) => r.url === URL).flush(body);

  it('emits loading, then loaded', () => {
    expect(emitted.map((e) => e.state)).toEqual(['loading']);
    flush();
    expect(emitted.map((e) => e.state)).toEqual(['loading', 'loaded']);
  });

  it('maps an HTTP error to error and retry() reloads', () => {
    http.expectOne((r) => r.url === URL).flush('boom', { status: 500, statusText: 'Server Error' });
    expect(emitted.at(-1)?.state).toBe('error');
    service.retry();
    expect(emitted.at(-1)?.state).toBe('loading');
    flush();
    expect(emitted.at(-1)?.state).toBe('loaded');
  });

  it('keeps the last value on a refresh without emitting loading', () => {
    flush();
    const before = emitted.length;
    service.refresh$.next();
    expect(emitted.length).toBe(before);
    flush();
    expect(emitted.length).toBe(before + 1);
    expect(emitted.slice(before).map((e) => e.state)).toEqual(['loaded']);
  });

  it('does not refetch when the query is re-emitted unchanged', async () => {
    flush();
    await TestBed.inject(Router).navigate([], { queryParams: { unrelated: '1' } });
    http.expectNone((r) => r.url === URL);
  });

  it('emits loading then loaded with a new request when the query changes', async () => {
    flush();
    const before = emitted.length;
    await TestBed.inject(Router).navigate([], { queryParams: { q: 'abc' } });
    expect(emitted.slice(before).map((e) => e.state)).toEqual(['loading']);
    http.expectOne((r) => r.url === URL && r.params.get('q') === 'abc').flush({ data: {} });
    expect(emitted.slice(before).map((e) => e.state)).toEqual(['loading', 'loaded']);
  });

  it('shows error, never loading, when a quiet refresh fails', () => {
    flush();
    const before = emitted.length;
    service.refresh$.next();
    http.expectOne((r) => r.url === URL).flush('boom', { status: 500, statusText: 'Server Error' });
    expect(emitted.slice(before).map((e) => e.state)).toEqual(['error']);
  });

  it('fetches meta once and refetches it on retry', () => {
    const states: string[] = [];
    const sub = service.meta$.subscribe((v) => states.push(v.state));
    service.meta$.subscribe();
    flush();
    http.expectOne('/api/v1/meta').flush({ data: {} });
    expect(states).toEqual(['loading', 'loaded']);
    service.retry();
    http.expectOne((r) => r.url === URL).flush({ data: {} });
    http.expectOne('/api/v1/meta').flush({ data: {} });
    sub.unsubscribe();
  });
});
