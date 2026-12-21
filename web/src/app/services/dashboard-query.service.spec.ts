import { TestBed } from '@angular/core/testing';
import { NavigationEnd, provideRouter, Router } from '@angular/router';
import { filter, firstValueFrom } from 'rxjs';
import { BROWSER_TZ, DashboardQueryService } from './dashboard-query.service';

describe('DashboardQueryService', () => {
  function setup() {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: '**', children: [] }]), { provide: BROWSER_TZ, useValue: 'Europe/London' }],
    });
    const router = TestBed.inject(Router);
    // Resolves when the next navigation finishes, so no test waits on wall-clock time.
    const navigated = (act: () => void) => {
      const done = firstValueFrom(router.events.pipe(filter((e) => e instanceof NavigationEnd)));
      act();
      return done;
    };
    return { svc: TestBed.inject(DashboardQueryService), router, navigated };
  }

  it('defaults to the browser time zone', async () => {
    const { svc, router } = setup();
    await router.navigateByUrl('/');
    const q = await firstValueFrom(svc.query$);
    expect(q.tz).toBe('Europe/London');
    expect(q.preset).toBe('7d');
  });

  it('update merges, writes the URL and emits the new query', async () => {
    const { svc, router, navigated } = setup();
    await router.navigateByUrl('/');
    await navigated(() => svc.update({ sources: ['social'] }));
    await navigated(() => svc.update({ preset: '30d' }));
    expect(router.url).toBe('/?preset=30d&source=social');
    const q = await firstValueFrom(svc.query$);
    expect(q.sources).toEqual(['social']);
    expect(q.preset).toBe('30d');
  });

  it('reset clears the URL', async () => {
    const { svc, router, navigated } = setup();
    await router.navigateByUrl('/?preset=60d');
    await navigated(() => svc.reset());
    expect(router.url).toBe('/');
  });
});
