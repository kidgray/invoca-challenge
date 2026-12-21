import { BreakpointObserver } from '@angular/cdk/layout';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { SourceTable } from './source-table';
import { direct, dto, paidSearch, social } from './testing';

describe('SourceTable', () => {
  const narrow$ = new BehaviorSubject({ matches: false });

  async function render(rows = [paidSearch, social, direct]) {
    TestBed.configureTestingModule({
      providers: [{ provide: BreakpointObserver, useValue: { observe: () => narrow$ } }],
    });
    const fixture = TestBed.createComponent(SourceTable);
    fixture.componentRef.setInput('data', dto(rows));
    await fixture.whenStable();
    return fixture;
  }

  beforeEach(() => narrow$.next({ matches: false }));

  const bodyRows = (el: HTMLElement) => Array.from(el.querySelectorAll('tr.mat-mdc-row'));

  it('shows one row per channel with all column headers', async () => {
    const el: HTMLElement = (await render()).nativeElement;
    expect(bodyRows(el).length).toBe(3);
    const headers = Array.from(el.querySelectorAll('th')).map((h) => h.textContent ?? '');
    for (const h of ['Source', 'Calls', 'Booked', 'Qualified lead', 'Not qualified', 'Missed', 'Voicemail', 'Pending', 'Booking rate', 'Qualified rate', 'Answer rate', 'Revenue', 'Est. budget / booking']) {
      expect(headers.some((t) => t.includes(h))).toBe(true);
    }
  });

  it('has a single info button explaining provisional rates, ahead of the sort headers and expand buttons', async () => {
    const el: HTMLElement = (await render()).nativeElement;
    expect(el.querySelectorAll('app-rate-info button').length).toBe(1);
    expect(el.querySelector('th app-rate-info')).toBeNull();
    expect(el.querySelector('app-rate-info button')?.getAttribute('aria-label')).toBe('Why recent booking, qualified and answer rates read low');
    const focusable = Array.from(el.querySelectorAll('button, [tabindex="0"]'));
    expect(focusable[0].closest('app-rate-info')).not.toBeNull();
    expect(focusable[1].closest('th')).not.toBeNull();
    expect(focusable.some((f) => f.getAttribute('aria-label')?.startsWith('Expand '))).toBe(true);
  });

  it('toggles aria-expanded and shows child rows when the expand button is clicked', async () => {
    const fixture = await render();
    const el: HTMLElement = fixture.nativeElement;
    const button = () => el.querySelector<HTMLButtonElement>('button[aria-label$="Paid search"]')!;
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(button().getAttribute('aria-label')).toBe('Expand Paid search');
    button().click();
    await fixture.whenStable();
    expect(button().getAttribute('aria-expanded')).toBe('true');
    expect(button().getAttribute('aria-label')).toBe('Collapse Paid search');
    expect(bodyRows(el).length).toBe(6);
    expect(el.querySelectorAll('.child').length).toBe(3);
    expect(el.querySelectorAll('tr.mat-mdc-row button[aria-expanded]').length).toBe(2);
  });

  it('shows the totals calls in the footer', async () => {
    const el: HTMLElement = (await render()).nativeElement;
    const footer = el.querySelector('tr.mat-mdc-footer-row')!;
    expect(footer.textContent).toContain('All sources');
    expect(footer.textContent).toContain('600');
  });

  it('shows only the four core columns below 600 px', async () => {
    narrow$.next({ matches: true });
    const el: HTMLElement = (await render()).nativeElement;
    const headers = Array.from(el.querySelectorAll('th')).map((h) => h.textContent?.trim());
    expect(headers.length).toBe(4);
  });

  it('shows the empty state when there are no rows', async () => {
    const el: HTMLElement = (await render([])).nativeElement;
    expect(el.textContent).toContain('No calls match these filters');
    expect(el.querySelector('table')).toBeNull();
  });

  it('emits clearFilters from the empty-state button', async () => {
    const fixture = await render([]);
    const clear = vi.fn();
    fixture.componentInstance.clearFilters.subscribe(clear);
    const button = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find((b) => b.textContent?.includes('Clear filters'));
    button?.click();
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it('reuses DOM rows when refreshed data has new objects with the same keys', async () => {
    const fixture = await render();
    const el: HTMLElement = fixture.nativeElement;
    const button = () => el.querySelector<HTMLButtonElement>('button[aria-label$="Paid search"]')!;
    const before = button();
    const row = before.closest('tr');
    fixture.componentRef.setInput('data', dto([structuredClone(paidSearch), structuredClone(social), structuredClone(direct)]));
    await fixture.whenStable();
    expect(button()).toBe(before);
    expect(button().closest('tr')).toBe(row);
  });

  it('sorts the rows when a sortable header is clicked, and reverses on a second click', async () => {
    const fixture = await render();
    const el: HTMLElement = fixture.nativeElement;
    const labels = () => bodyRows(el).map((r) => r.querySelector('.label')?.textContent?.trim());
    const callsHeader = () => [...el.querySelectorAll<HTMLElement>('th')].find((h) => h.textContent?.includes('Calls'))!;
    expect(labels()).toEqual(['Paid search', 'Social', 'Direct']);
    callsHeader().click();
    await fixture.whenStable();
    expect(labels()).toEqual(['Direct', 'Social', 'Paid search']);
    expect(callsHeader().getAttribute('aria-sort')).toBe('ascending');
    callsHeader().click();
    await fixture.whenStable();
    expect(labels()).toEqual(['Paid search', 'Social', 'Direct']);
    expect(callsHeader().getAttribute('aria-sort')).toBe('descending');
  });
});
