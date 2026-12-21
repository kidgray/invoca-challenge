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

function render(outcomeFilterActive?: boolean) {
  const fixture = TestBed.createComponent(KpiHeader);
  fixture.componentRef.setInput('totals', totals);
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
    expect(text).toContain('5000');
    expect(text).toContain('Answer rate');
    expect(text).toContain('Booking rate');
    expect(text).toContain('Est. budget per booking');
    expect(text).toContain('$120');
    expect(text).toContain('Budget, not spend');
    expect(el.querySelectorAll('app-rate-cell').length).toBe(2);
  });

  it('shows the outcome-filter note only when active', () => {
    expect(render(false).textContent).not.toContain('Rates include all outcomes');
    expect(render(true).textContent).toContain('Rates include all outcomes');
  });
});
