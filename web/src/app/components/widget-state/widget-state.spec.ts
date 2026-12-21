import { TestBed } from '@angular/core/testing';
import { WidgetState } from './widget-state';

function render(state: 'loading' | 'error', what = 'call volume') {
  const fixture = TestBed.createComponent(WidgetState);
  fixture.componentRef.setInput('state', state);
  fixture.componentRef.setInput('what', what);
  const retry = vi.fn();
  fixture.componentInstance.retry.subscribe(retry);
  fixture.detectChanges();
  return { el: fixture.nativeElement as HTMLElement, retry };
}

describe('WidgetState', () => {
  it('shows a busy skeleton with a screen-reader label while loading', () => {
    const { el } = render('loading');
    const skeleton = el.querySelector('[aria-busy="true"]');
    expect(skeleton).not.toBeNull();
    expect(skeleton?.textContent).toContain('Loading call volume');
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows an alert with the widget named and a Retry button on error', () => {
    const { el, retry } = render('error');
    const alert = el.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Couldn't load call volume.");
    expect(el.querySelector('[aria-busy]')).toBeNull();
    alert?.querySelector('button')?.click();
    expect(retry).toHaveBeenCalledTimes(1);
    expect(alert?.querySelector('button')?.textContent?.trim()).toBe('Retry');
  });

  it('names the widget in the Retry button so two failures are not two identical buttons', () => {
    const { el } = render('error', 'the outcomes table');
    expect(el.querySelector('button')?.getAttribute('aria-label')).toBe('Retry loading the outcomes table');
  });
});
