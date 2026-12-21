import { TestBed } from '@angular/core/testing';
import type { ActivityEntryDto } from '@contracts/api.js';
import type { CallDto } from '@contracts/domain.js';
import type { Loadable } from '../../services/dashboard-data.service';
import type { FeedState } from '../../services/feed-reducer';
import { ActivityFeed } from './activity-feed';

const call = (c: Partial<CallDto> = {}): CallDto => ({
  callId: 'c1', startedAt: '2026-10-29T15:00:00Z', endedAt: '2026-10-29T15:05:00Z', durationSeconds: 300,
  callerNumberHash: 'h', trackingNumber: '+1-555-0101', campaignId: 'cmp_02', campaignName: 'Search - Core Services',
  channel: 'paid_search', locationId: 'loc_01', locationName: 'Northside Office', answered: true, outcome: 'pending',
  revenueUsd: null, agentId: 'agt_01', updatedAt: '2026-10-29T15:06:00Z', ...c,
});
const entry = (seq: number, kind: ActivityEntryDto['kind'], c: Partial<CallDto> = {}): ActivityEntryDto =>
  ({ seq, kind, at: '2026-10-29T15:06:00Z', call: call(c) });
const loaded = (entries: ActivityEntryDto[]): Loadable<FeedState> =>
  ({ state: 'loaded', value: { epoch: 1, highWater: 1, entries, buffered: [], ready: true } });

function render(feed: Loadable<FeedState>) {
  const fixture = TestBed.createComponent(ActivityFeed);
  fixture.componentRef.setInput('feed', feed);
  fixture.componentRef.setInput('tz', 'America/New_York');
  fixture.componentRef.setInput('asOf', '2026-10-29T17:00:00.000Z');
  fixture.detectChanges();
  return fixture;
}
const items = (f: { nativeElement: HTMLElement }) =>
  [...f.nativeElement.querySelectorAll('li')].map((li) => li.textContent!.replace(/\s+/g, ' ').trim());

describe('ActivityFeed', () => {
  it('renders a pending new call with channel, campaign and location', () => {
    expect(items(render(loaded([entry(1, 'new_call')])))).toEqual([
      'New call · Paid search › Search - Core Services · Northside Office · 5m 00s · Pending',
    ]);
  });

  it('omits the campaign when there is none', () => {
    const f = render(loaded([entry(1, 'new_call', { campaignName: null, outcome: 'voicemail' })]));
    expect(items(f)).toEqual(['New call · Paid search · Northside Office · 5m 00s · Voicemail']);
  });

  it('renders a booked outcome with revenue', () => {
    const f = render(loaded([entry(2, 'outcome_arrived', { outcome: 'booked', revenueUsd: 450 })]));
    expect(items(f)).toEqual(['Outcome arrived · call from 2 h ago → Booked, $450']);
  });

  it('renders a non-booked outcome without revenue', () => {
    const f = render(loaded([entry(2, 'outcome_arrived', { outcome: 'qualified_lead' })]));
    expect(items(f)).toEqual(['Outcome arrived · call from 2 h ago → Qualified lead']);
  });

  it('renders an updated call in the new-call shape', () => {
    const f = render(loaded([entry(3, 'call_updated', { outcome: 'not_qualified' })]));
    expect(items(f)).toEqual(['Call updated · Paid search › Search - Core Services · Northside Office · 5m 00s · Not qualified']);
  });

  it('styles an outcome arrival apart from a new call', () => {
    const f = render(loaded([entry(2, 'outcome_arrived', { outcome: 'booked', revenueUsd: 450 }), entry(1, 'new_call')]));
    const [arrived, created] = [...f.nativeElement.querySelectorAll('li')] as HTMLElement[];
    expect(arrived!.classList.contains('outcome-arrived')).toBe(true);
    expect(created!.classList.contains('outcome-arrived')).toBe(false);
  });

  it('has a quiet live region and a test id', () => {
    const f = render(loaded([entry(1, 'new_call')]));
    expect(f.nativeElement.getAttribute('data-testid')).toBe('activity-feed');
    expect(f.nativeElement.querySelector('ul')?.getAttribute('aria-live')).toBe('off');
    // The scrolling list is a tab stop, the last one on the page.
    expect(f.nativeElement.querySelector('ul')?.getAttribute('tabindex')).toBe('0');
  });

  it('shows a busy placeholder while loading', () => {
    expect(render({ state: 'loading' }).nativeElement.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('shows an alert with Retry on error', () => {
    const f = render({ state: 'error' });
    let retries = 0;
    f.componentInstance.retry.subscribe(() => retries++);
    const alert: HTMLElement = f.nativeElement.querySelector('[role="alert"]');
    expect(alert.textContent).toContain("Couldn't load the activity feed.");
    alert.querySelector('button')!.click();
    expect(retries).toBe(1);
  });

  it('emits the drawn high-water seq once, and again only when it changes', () => {
    const fixture = TestBed.createComponent(ActivityFeed);
    const seen: number[] = [];
    fixture.componentInstance.rendered.subscribe((n) => seen.push(n));
    const set = (feed: Loadable<FeedState>) => {
      fixture.componentRef.setInput('feed', feed);
      fixture.componentRef.setInput('tz', 'America/New_York');
      fixture.componentRef.setInput('asOf', '2026-10-29T17:00:00.000Z');
      fixture.detectChanges();
    };
    set({ state: 'loading' });
    expect(seen).toEqual([]);
    set({ state: 'loaded', value: { epoch: 1, highWater: 4, entries: [entry(4, 'new_call')], buffered: [], ready: true } });
    expect(seen).toEqual([4]);
    expect(items(fixture)).toHaveLength(1);
    fixture.detectChanges();
    set({ state: 'loaded', value: { epoch: 1, highWater: 4, entries: [entry(4, 'new_call')], buffered: [], ready: true } });
    expect(seen).toEqual([4]);
    set({ state: 'loaded', value: { epoch: 1, highWater: 5, entries: [entry(5, 'new_call'), entry(4, 'new_call')], buffered: [], ready: true } });
    expect(seen).toEqual([4, 5]);
  });
});
