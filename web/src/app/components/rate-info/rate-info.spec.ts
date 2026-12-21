import { TestBed } from '@angular/core/testing';
import { RateInfo, PROVISIONAL_TOOLTIP } from './rate-info';

describe('RateInfo', () => {
  async function render() {
    const fixture = TestBed.createComponent(RateInfo);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('is one real button, so it is reachable by keyboard and touch', async () => {
    const button = (await render()).querySelector('button')!;
    expect(button.getAttribute('type')).toBe('button');
    expect(button.getAttribute('tabindex')).toBeNull();
  });

  it('is named for what it explains and described by the tooltip copy, not named twice', async () => {
    const el = await render();
    const button = el.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe('Why recent rates read low');
    expect(PROVISIONAL_TOOLTIP).toBe('Outcomes can arrive up to 72 hours after a call, so recent rates tend to read low.');
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.querySelector('.mat-mdc-tooltip')?.textContent).toContain(PROVISIONAL_TOOLTIP);
  });

  it('names the metric it explains', async () => {
    const fixture = TestBed.createComponent(RateInfo);
    fixture.componentRef.setInput('metric', 'booking rates');
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('button').getAttribute('aria-label')).toBe('Why recent booking rates read low');
  });

  const wait = () => new Promise((resolve) => setTimeout(resolve, 50));
  const tooltipText = () => document.querySelector('.mat-mdc-tooltip')?.textContent ?? '';

  it('keeps the tooltip open when a click follows hover', async () => {
    const button = (await render()).querySelector('button')!;
    button.dispatchEvent(new MouseEvent('mouseenter'));
    await wait();
    expect(tooltipText()).toContain(PROVISIONAL_TOOLTIP);
    button.click();
    await wait();
    expect(tooltipText()).toContain(PROVISIONAL_TOOLTIP);
  });

  it('keeps the tooltip open when a click (Enter or Space) follows focus', async () => {
    const button = (await render()).querySelector('button')!;
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    button.focus();
    await wait();
    button.click();
    await wait();
    expect(tooltipText()).toContain(PROVISIONAL_TOOLTIP);
  });
});
