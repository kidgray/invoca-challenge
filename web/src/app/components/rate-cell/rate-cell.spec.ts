import { TestBed } from '@angular/core/testing';
import type { RateDto } from '@contracts/api.js';
import { RateCell } from './rate-cell';

function render(rate: RateDto) {
  const fixture = TestBed.createComponent(RateCell);
  fixture.componentRef.setInput('rate', rate);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

const base: RateDto = { value: 0.23, n: 112, ciLow: 0.18, ciHigh: 0.29, lowSample: false, provisional: false };

describe('RateCell', () => {
  it('renders a dash and no whisker when value is null', () => {
    const el = render({ value: null, n: 0, ciLow: null, ciHigh: null, lowSample: false, provisional: false });
    expect(el.textContent).toContain('—');
    expect(el.querySelector('.whisker')).toBeNull();
    expect(el.querySelector('.visually-hidden')?.textContent?.trim()).toBe('no data');
  });

  it('shows the percent, whisker and n', () => {
    const el = render(base);
    expect(el.textContent).toContain('23%');
    expect(el.textContent).toContain('n = 112');
    expect(el.querySelector('.whisker')).not.toBeNull();
    expect(el.querySelector('.low-sample')).toBeNull();
    expect(el.querySelector('.provisional')).toBeNull();
  });

  it('shows low sample when flagged', () => {
    const el = render({ ...base, n: 20, lowSample: true });
    expect(el.textContent).toContain('low sample');
  });

  it('shows the provisional badge', () => {
    const el = render({ ...base, provisional: true });
    expect(el.querySelector('.provisional')?.textContent?.trim()).toBe('provisional');
  });

  it('gives screen readers the interval as text, with no tab stop and no duplicated name', () => {
    const el = render(base);
    expect(el.querySelector('.visually-hidden')?.textContent?.trim()).toBe('95% CI 18%–29%');
    expect(el.querySelector('[tabindex]')).toBeNull();
    expect(el.querySelector('[aria-label]')).toBeNull();
    expect(el.querySelector('[aria-describedby]')).toBeNull();
  });

  it('lays every variant out the same: value and whisker on one line, n and labels on a second', () => {
    for (const rate of [base, { ...base, n: 20, lowSample: true }, { ...base, provisional: true }]) {
      const el = render(rate);
      expect(el.querySelector('.main > .value')).not.toBeNull();
      expect(el.querySelector('.main > .whisker')).not.toBeNull();
      expect(el.querySelector('.meta > .n')?.textContent).toContain('n = ');
    }
    const both = render({ ...base, n: 20, lowSample: true, provisional: true });
    expect(both.querySelector('.meta .low-sample')?.textContent?.trim()).toBe('low sample');
    expect(both.querySelector('.meta .provisional')?.textContent?.trim()).toBe('provisional');
  });

  it('keeps the provisional badge out of the tab order', () => {
    const el = render({ ...base, provisional: true });
    expect(el.querySelector('.provisional')?.getAttribute('tabindex')).toBeNull();
  });

  it('marks a low-sample rate with the muted .low class and leaves a sampled one plain', () => {
    expect(render({ ...base, n: 29, lowSample: true }).querySelector('.rate-cell')?.classList.contains('low')).toBe(true);
    expect(render({ ...base, n: 112, lowSample: false }).querySelector('.rate-cell')?.classList.contains('low')).toBe(false);
  });

  it('words the interval and the provisional state as text, and puts the interval on the whisker as its tooltip', () => {
    const el = render({ ...base, provisional: true });
    expect(el.querySelector('.whisker')?.getAttribute('title')).toBe('95% CI 18%–29%');
    expect(el.querySelector('.provisional')?.textContent?.trim()).toBe('provisional');
  });

  it('positions the whisker interval and dot on a 0-100% scale from the rate and its bounds', () => {
    const el = render(base);
    const interval = el.querySelector<HTMLElement>('.interval')!;
    const dot = el.querySelector<HTMLElement>('.dot')!;
    expect(parseFloat(interval.style.left)).toBeCloseTo(18);
    expect(parseFloat(interval.style.width)).toBeCloseTo(11);
    expect(parseFloat(dot.style.left)).toBeCloseTo(23);
  });

  it('draws the dot but no interval bar when the bounds are missing', () => {
    const el = render({ ...base, ciLow: null, ciHigh: null });
    expect(el.querySelector('.interval')).toBeNull();
    expect(el.querySelector('.dot')).not.toBeNull();
  });
});
