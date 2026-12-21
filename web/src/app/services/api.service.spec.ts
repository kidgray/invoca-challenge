import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ApiService } from './api.service';

describe('ApiService', () => {
  let api: ApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(ApiService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('repeats array params', () => {
    api.outcomesBySource({ source: ['a', 'b'] }).subscribe();
    http.expectOne('/api/v1/metrics/outcomes-by-source?source=a&source=b').flush({});
  });

  it('requests meta', () => {
    api.meta().subscribe();
    http.expectOne('/api/v1/meta').flush({});
  });

  it('adds the interval for volume', () => {
    api.volume({ tz: 'UTC' }, 'hour').subscribe();
    http.expectOne('/api/v1/metrics/volume?tz=UTC&interval=hour').flush({});
  });

  it('adds before and limit for activity only when given', () => {
    api.activity({ tz: 'UTC' }, null).subscribe();
    http.expectOne('/api/v1/activity?tz=UTC').flush({});
    api.activity({ tz: 'UTC' }, 42, 20).subscribe();
    http.expectOne('/api/v1/activity?tz=UTC&before=42&limit=20').flush({});
  });

  it('posts a reload', () => {
    let epoch = 0;
    api.reload().subscribe((r) => (epoch = r.replayEpoch));
    const req = http.expectOne('/api/v1/replay/reload');
    expect(req.request.method).toBe('POST');
    req.flush({ replayEpoch: 3 });
    expect(epoch).toBe(3);
  });
});
