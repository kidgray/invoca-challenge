import { TestBed } from '@angular/core/testing';
import type { MetaDto } from '@contracts/api.js';
import type { DashboardQuery } from '../../services/dashboard-query';
import { FiltersPanel } from './filters-panel';

const META: MetaDto = {
  channels: [
    { key: 'paid_search', label: 'Paid search' },
    { key: 'social', label: 'Social' },
  ],
  campaigns: [
    { campaignId: 'cmp_01', name: 'Search - Core Services', channel: 'paid_search', dailyBudgetUsd: 100 },
    { campaignId: 'cmp_02', name: 'Search - Brand', channel: 'paid_search', dailyBudgetUsd: 50 },
    { campaignId: 'cmp_03', name: 'Social - Retargeting', channel: 'social', dailyBudgetUsd: 40 },
  ],
  locations: [
    { locationId: 'loc_01', name: 'Northside Office', timezone: 'America/Chicago' },
    { locationId: 'loc_02', name: 'Downtown Office', timezone: 'America/Chicago' },
    { locationId: 'loc_03', name: 'Canyon Office', timezone: 'America/Phoenix' },
    { locationId: 'loc_04', name: 'Harbor Office', timezone: 'America/New_York' },
    { locationId: 'loc_05', name: 'Summit Office', timezone: 'America/Denver' },
    { locationId: 'loc_06', name: 'Coast Office', timezone: 'America/Los_Angeles' },
  ],
  outcomes: ['booked', 'qualified_lead', 'not_qualified', 'missed', 'voicemail', 'pending'],
  dataset: { firstCallAt: '2026-08-31T12:00:00Z', lastCallAt: '2026-10-30T02:22:51Z' },
  dataQuality: { rowsRead: 0, rowsRejected: {} },
  replay: { start: '2026-10-29T12:00:00Z', speed: 60 },
};

const query = (overrides: Partial<DashboardQuery> = {}): DashboardQuery => ({
  preset: '7d', from: null, to: null, sources: [], outcomes: [], q: '', tz: 'America/Chicago', ...overrides,
});

describe('FiltersPanel', () => {
  let element: HTMLElement;
  let emitted: DashboardQuery[];
  let fixture: ReturnType<typeof TestBed.createComponent<FiltersPanel>>;

  async function render(value: DashboardQuery, browserTz = 'America/Chicago', meta: MetaDto | null = META) {
    fixture = TestBed.createComponent(FiltersPanel);
    fixture.componentRef.setInput('value', value);
    fixture.componentRef.setInput('meta', meta);
    fixture.componentRef.setInput('browserTz', browserTz);
    emitted = [];
    fixture.componentInstance.valueChange.subscribe((next) => emitted.push(next));
    element = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  }

  async function rerender(value: DashboardQuery) {
    fixture.componentRef.setInput('value', value);
    await fixture.whenStable();
  }

  function checkbox(label: string): HTMLInputElement {
    const box = [...element.querySelectorAll('mat-checkbox')].find((c) => c.textContent?.trim() === label);
    return box!.querySelector('input')!;
  }

  const fieldset = (legend: string) =>
    [...element.querySelectorAll('fieldset')].find((f) => f.querySelector('legend')?.textContent?.trim() === legend)!;

  const toggle = (label: string) =>
    [...element.querySelectorAll('mat-button-toggle button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;

  it('offers the four date range choices and marks the current preset', async () => {
    await render(query({ preset: '30d' }));
    const labels = [...element.querySelectorAll('mat-button-toggle')].map((t) => t.textContent?.trim());
    expect(labels).toEqual(['Last 7 days', 'Last 30 days', 'Last 60 days', 'Custom']);
    expect(toggle('Last 30 days').getAttribute('aria-checked')).toBe('true');
  });

  it('choosing Last 30 days emits the preset and clears a custom range', async () => {
    const value = query({ preset: '7d', from: '2026-10-01', to: '2026-10-05', sources: ['social'] });
    await render(value);
    toggle('Last 30 days').click();
    expect(emitted).toEqual([{ ...value, preset: '30d', from: null, to: null }]);
    expect(value.from).toBe('2026-10-01');
  });

  it('Custom reveals the date range without emitting', async () => {
    await render(query());
    expect(element.querySelector('mat-date-range-input')).toBeNull();
    toggle('Custom').click();
    await fixture.whenStable();
    expect(element.querySelector('mat-date-range-input')).not.toBeNull();
    expect(emitted).toEqual([]);
  });

  it('shows the custom range when the query carries one', async () => {
    await render(query({ from: '2026-10-01', to: '2026-10-05' }));
    expect(element.querySelector('mat-date-range-input')).not.toBeNull();
    expect(toggle('Custom').getAttribute('aria-checked')).toBe('true');
  });

  it('emits local calendar dates once both ends of the range are typed', async () => {
    await render(query({ tz: 'Pacific/Auckland' }));
    toggle('Custom').click();
    await fixture.whenStable();
    const [start, end] = [...element.querySelectorAll<HTMLInputElement>('mat-date-range-input input')];
    start.value = '10/20/2026';
    start.dispatchEvent(new Event('input'));
    start.dispatchEvent(new Event('change'));
    expect(emitted).toEqual([]);
    end.value = '10/25/2026';
    end.dispatchEvent(new Event('input'));
    end.dispatchEvent(new Event('change'));
    expect(emitted).toEqual([{ ...query({ tz: 'Pacific/Auckland' }), from: '2026-10-20', to: '2026-10-25' }]);
  });

  it('limits the picker to the dataset days in the selected timezone', async () => {
    await render(query({ tz: 'America/Chicago' }));
    const bounds = fixture.componentInstance as unknown as { minDate: Date; maxDate: Date };
    // 02:22Z on Oct 30 is still Oct 29 in Chicago.
    expect([bounds.minDate.getFullYear(), bounds.minDate.getMonth(), bounds.minDate.getDate()]).toEqual([2026, 7, 31]);
    expect([bounds.maxDate.getFullYear(), bounds.maxDate.getMonth(), bounds.maxDate.getDate()]).toEqual([2026, 9, 29]);
  });

  it('ticking Paid search emits the channel key', async () => {
    await render(query());
    checkbox('Paid search').click();
    expect(emitted).toEqual([query({ sources: ['paid_search'] })]);
  });

  it('lists every campaign and No campaign under each channel, indented in a labelled group', async () => {
    await render(query());
    expect(fieldset('Marketing source').querySelectorAll('[role=group]').length).toBe(2);
    const names = [...element.querySelectorAll('[role=group]')[0].querySelectorAll('mat-checkbox')].map((c) => c.textContent?.trim());
    expect(names).toEqual(['Search - Core Services', 'Search - Brand', 'No campaign']);
  });

  it('shows campaigns checked under a checked channel', async () => {
    await render(query({ sources: ['paid_search'] }));
    expect(checkbox('Paid search').checked).toBe(true);
    expect(checkbox('Search - Brand').checked).toBe(true);
    expect(checkbox('Social - Retargeting').checked).toBe(false);
  });

  it('ticking one campaign makes the channel indeterminate', async () => {
    await render(query());
    checkbox('Search - Core Services').click();
    expect(emitted).toEqual([query({ sources: ['paid_search/cmp_01'] })]);
    await rerender(emitted[0]);
    expect(checkbox('Paid search').indeterminate).toBe(true);
    expect(checkbox('Paid search').checked).toBe(false);
  });

  it('unticking a campaign under a checked channel replaces the channel key with the rest', async () => {
    await render(query({ sources: ['paid_search', 'social'] }));
    checkbox('Search - Brand').click();
    expect(emitted).toEqual([query({ sources: ['social', 'paid_search/cmp_01', 'paid_search/none'] })]);
  });

  it('ticking the last unticked campaign collapses back to the channel key', async () => {
    await render(query({ sources: ['paid_search/cmp_01', 'paid_search/none'] }));
    checkbox('Search - Brand').click();
    expect(emitted).toEqual([query({ sources: ['paid_search'] })]);
  });

  it('unticking a checked channel removes it and its campaign keys', async () => {
    await render(query({ sources: ['paid_search', 'social/cmp_03'] }));
    checkbox('Paid search').click();
    expect(emitted).toEqual([query({ sources: ['social/cmp_03'] })]);
  });

  it('ticking an indeterminate channel selects the whole channel', async () => {
    await render(query({ sources: ['paid_search/cmp_01'] }));
    checkbox('Paid search').click();
    expect(emitted).toEqual([query({ sources: ['paid_search'] })]);
  });

  it('describes the outcome group with the hint only while an outcome is checked', async () => {
    await render(query());
    expect(element.textContent).not.toContain('Rates include all outcomes');
    checkbox('Booked').click();
    expect(emitted).toEqual([query({ outcomes: ['booked'] })]);
    await rerender(emitted[0]);
    const hint = element.querySelector('p.hint')!;
    expect(hint.textContent?.trim()).toBe('Rates include all outcomes');
    const group = hint.closest('fieldset')!;
    expect(hint.id).not.toBe('');
    expect(group.getAttribute('aria-describedby')).toBe(hint.id);
  });

  it('leaves the outcome group without aria-describedby while no hint renders', async () => {
    await render(query());
    expect(fieldset('Outcome').hasAttribute('aria-describedby')).toBe(false);
  });

  it('gives each panel instance its own hint id', async () => {
    await render(query({ outcomes: ['booked'] }));
    const second = TestBed.createComponent(FiltersPanel);
    second.componentRef.setInput('value', query({ outcomes: ['booked'] }));
    second.componentRef.setInput('browserTz', 'America/Chicago');
    await second.whenStable();
    const first = element.querySelector('p.hint')!.id;
    const other = (second.nativeElement as HTMLElement).querySelector('p.hint')!.id;
    expect(first).not.toBe(other);
  });

  it('names the two date inputs for assistive technology', async () => {
    await render(query({ from: '2026-10-01', to: '2026-10-05' }));
    expect(element.querySelector('input[matStartDate]')?.getAttribute('aria-label')).toBe('Start date');
    expect(element.querySelector('input[matEndDate]')?.getAttribute('aria-label')).toBe('End date');
  });

  it('offers all six outcomes and keeps them in a stable order', async () => {
    await render(query({ outcomes: ['voicemail'] }));
    checkbox('Booked').click();
    expect(emitted).toEqual([query({ outcomes: ['booked', 'voicemail'] })]);
    expect([...fieldset('Outcome').querySelectorAll('mat-checkbox')].map((c) => c.textContent?.trim())).toEqual([
      'Booked', 'Qualified lead', 'Not qualified', 'Missed', 'Voicemail', 'Pending',
    ]);
  });

  it('offers the browser zone, the five office zones and UTC, even outside the office zones', async () => {
    await render(query({ tz: 'Europe/London' }), 'Europe/London');
    (element.querySelector('mat-select .mat-mdc-select-trigger') as HTMLElement).click();
    await fixture.whenStable();
    const options = [...document.querySelectorAll('mat-option')].map((o) => o.textContent?.trim());
    expect(options).toEqual([
      'Browser (Europe/London)',
      'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/New_York', 'America/Phoenix',
      'UTC',
    ]);
  });

  it('does not repeat the browser zone when it is an office zone', async () => {
    await render(query(), 'America/Denver');
    (element.querySelector('mat-select .mat-mdc-select-trigger') as HTMLElement).click();
    await fixture.whenStable();
    const options = [...document.querySelectorAll('mat-option')].map((o) => o.textContent?.trim());
    expect(options.filter((o) => o?.includes('Denver'))).toEqual(['Browser (America/Denver)']);
    expect(options.length).toBe(6);
  });

  it('hides the source group until the metadata loads', async () => {
    await render(query(), 'America/Chicago', null);
    expect(element.querySelector('legend')?.textContent).toContain('Date range');
    expect([...element.querySelectorAll('legend')].map((l) => l.textContent?.trim())).toEqual(['Date range', 'Outcome']);
    expect(element.querySelector('mat-button-toggle-group')).not.toBeNull();
  });

  it('picking one custom date and then a preset closes the custom range and emits only the preset', async () => {
    await render(query());
    toggle('Custom').click();
    await fixture.whenStable();
    const [start] = [...element.querySelectorAll<HTMLInputElement>('mat-date-range-input input')];
    start.value = '10/20/2026';
    start.dispatchEvent(new Event('input'));
    start.dispatchEvent(new Event('change'));
    expect(emitted).toEqual([]);
    toggle('Last 60 days').click();
    await fixture.whenStable();
    expect(emitted).toEqual([query({ preset: '60d' })]);
    expect(element.querySelector('mat-date-range-input')).toBeNull();
    await rerender(emitted[0]);
    expect(toggle('Last 60 days').getAttribute('aria-checked')).toBe('true');
    expect(toggle('Custom').getAttribute('aria-checked')).toBe('false');
  });

  // A zone chosen through a shared URL is a valid IANA zone that is not on offer: it stays visible and selected
  // rather than silently reverting to the browser zone (design §9.1, the API accepts any IANA zone).
  it('lists a URL timezone that is not on offer and shows it as the selection', async () => {
    await render(query({ tz: 'Asia/Tokyo' }), 'America/Chicago');
    expect(element.querySelector('mat-select')?.textContent).toContain('Asia/Tokyo');
    (element.querySelector('mat-select .mat-mdc-select-trigger') as HTMLElement).click();
    await fixture.whenStable();
    const options = [...document.querySelectorAll('mat-option')];
    expect(options.map((o) => o.textContent?.trim())).toContain('Asia/Tokyo');
    expect(options.find((o) => o.textContent?.trim() === 'Asia/Tokyo')?.getAttribute('aria-selected')).toBe('true');
  });

  it('changing the timezone keeps a custom range and the other filters', async () => {
    const value = query({ from: '2026-10-01', to: '2026-10-05', sources: ['social'], outcomes: ['booked'] });
    await render(value);
    (element.querySelector('mat-select .mat-mdc-select-trigger') as HTMLElement).click();
    await fixture.whenStable();
    const phoenix = [...document.querySelectorAll<HTMLElement>('mat-option')].find((o) => o.textContent?.trim() === 'America/Phoenix')!;
    phoenix.click();
    await fixture.whenStable();
    expect(emitted).toEqual([{ ...value, tz: 'America/Phoenix' }]);
  });
});
