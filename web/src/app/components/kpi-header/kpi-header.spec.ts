import { TestBed } from '@angular/core/testing';
import type { RateDto, SourceMetrics } from '@contracts/api.js';
import { KpiHeader } from './kpi-header';

const rate: RateDto = { value: 0.3, n: 100, ciLow: 0.22, ciHigh: 0.4, lowSample: false, provisional: false };
const totals = {
  key: 'all',
  label: 'All',
  level: 'total',
  calls: 5000,
  outcomes: {},
  answerRate: rate,
  bookingRate: rate,
  qualifiedRate: rate,
  revenueUsd: 432894,
  budgetPerBookingUsd: 120,
  children: [],
} as unknown as SourceMetrics;

const empty = {
  ...totals,
  calls: 0,
  answerRate: { value: null, n: 0, ciLow: null, ciHigh: null, lowSample: false, provisional: false },
  bookingRate: { value: null, n: 0, ciLow: null, ciHigh: null, lowSample: false, provisional: false },
  revenueUsd: null,
  budgetPerBookingUsd: null,
} as unknown as SourceMetrics;

function render(outcomeFilterActive?: boolean, data: SourceMetrics = totals) {
  const fixture = TestBed.createComponent(KpiHeader);
  fixture.componentRef.setInput('totals', data);
  if (outcomeFilterActive !== undefined) fixture.componentRef.setInput('outcomeFilterActive', outcomeFilterActive);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('KpiHeader', () => {
  it('shows the five tiles with formatted values', () => {
    const el = render();
    const text = el.textContent ?? '';
    expect(text).toContain('$432,894');
    expect(text).toContain('Calls');
    expect(text).toContain('5,000');
    expect(text).toContain('Answer rate');
    expect(text).toContain('Booking rate');
    expect(text).toContain('Est. budget per booking');
    expect(text).toContain('$120');
    expect(text).toContain('Budget, not spend');
    expect(el.querySelectorAll('app-rate-cell').length).toBe(2);
  });

  it('has one info button on each rate tile and none on the count and money tiles', () => {
    const tiles = Array.from(render().querySelectorAll('.tile'));
    expect(tiles.map((t) => t.querySelectorAll('app-rate-info button').length)).toEqual([0, 1, 1, 0, 0]);
  });

  it('keeps the info buttons out of the headings and names each for its metric', () => {
    const el = render();
    expect(el.querySelector('h3 button')).toBeNull();
    const names = Array.from(el.querySelectorAll('app-rate-info button')).map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Why recent answer rates read low', 'Why recent booking rates read low']);
    expect(Array.from(el.querySelectorAll('h3')).map((h) => h.textContent?.trim())).toContain('Answer rate');
  });

  it('shows dashes, never NaN or n/a, when the selection matches no calls', () => {
    const el = render(false, empty);
    const text = el.textContent ?? '';
    expect(text).not.toMatch(/NaN|Infinity|n\/a|undefined|null/);
    expect(el.querySelectorAll('.big')[0].textContent?.trim()).toBe('0');
    expect(Array.from(el.querySelectorAll('.big')).slice(1).map((b) => b.textContent?.trim())).toEqual(['—', '—']);
    expect(Array.from(el.querySelectorAll('.value')).map((v) => v.textContent?.trim())).toEqual(['—', '—']);
  });

  it('shows the outcome-filter note only when active', () => {
    expect(render(false).textContent).not.toContain('Rates include all outcomes');
    expect(render(true).textContent).toContain('Rates include all outcomes');
  });
});
