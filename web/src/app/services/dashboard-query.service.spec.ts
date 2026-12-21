import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { BROWSER_TZ, DashboardQueryService } from './dashboard-query.service';

describe('DashboardQueryService', () => {
  function setup() {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: '**', children: [] }]), { provide: BROWSER_TZ, useValue: 'Europe/London' }],
    });
    return { svc: TestBed.inject(DashboardQueryService), router: TestBed.inject(Router) };
  }

  it('defaults to the browser time zone', async () => {
    const { svc, router } = setup();
    await router.navigateByUrl('/');
    const q = await firstValueFrom(svc.query$);
    expect(q.tz).toBe('Europe/London');
    expect(q.preset).toBe('7d');
  });

  it('update merges, writes the URL and emits the new query', async () => {
    const { svc, router } = setup();
    await router.navigateByUrl('/');
    svc.update({ sources: ['social'] });
    await new Promise((r) => setTimeout(r, 20));
    svc.update({ preset: '30d' });
    await new Promise((r) => setTimeout(r, 20));
    expect(router.url).toBe('/?preset=30d&source=social');
    const q = await firstValueFrom(svc.query$);
    expect(q.sources).toEqual(['social']);
    expect(q.preset).toBe('30d');
  });

  it('reset clears the URL', async () => {
    const { svc, router } = setup();
    await router.navigateByUrl('/?preset=60d');
    svc.reset();
    await new Promise((r) => setTimeout(r, 20));
    expect(router.url).toBe('/');
    expect(TestBed.inject(ActivatedRoute)).toBeTruthy();
  });
});
