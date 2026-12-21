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
    expect(el.querySelector('[aria-label]')?.getAttribute('aria-label')).toBe('— (no data), n = 0');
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

  it('has an aria-label with the interval and n', () => {
    const el = render(base);
    expect(el.querySelector('[aria-label]')?.getAttribute('aria-label')).toBe('23% (95% CI 18%–29%), n = 112');
  });
});
