import { OverlayContainer } from '@angular/cdk/overlay';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { convertToParamMap } from '@angular/router';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import type { MetaDto } from '@contracts/api.js';
import { parseDashboardQuery, type DashboardQuery } from '../../services/dashboard-query';
import { FiltersDrawer, type FiltersDrawerData } from './filters-drawer';

const META: MetaDto = {
  channels: [{ key: 'paid_search', label: 'Paid search' }],
  campaigns: [{ campaignId: 'cmp_01', name: 'Search - Core Services', channel: 'paid_search', dailyBudgetUsd: 100 }],
  locations: [{ locationId: 'loc_01', name: 'Northside Office', timezone: 'America/Chicago' }],
  outcomes: ['booked', 'qualified_lead', 'not_qualified', 'missed', 'voicemail', 'pending'],
  dataset: { firstCallAt: '2026-08-31T12:00:00Z', lastCallAt: '2026-10-30T02:22:51Z' },
  dataQuality: { rowsRead: 0, rowsRejected: {} },
  replay: { start: '2026-10-29T12:00:00Z', speed: 60 },
};

const BROWSER_TZ = 'America/Chicago';

describe('FiltersDrawer', () => {
  let element: HTMLElement;
  let close: ReturnType<typeof vi.fn>;
  let fixture: ReturnType<typeof TestBed.createComponent<FiltersDrawer>>;

  async function render(query: DashboardQuery): Promise<void> {
    close = vi.fn();
    const data: FiltersDrawerData = { query, meta: META, browserTz: BROWSER_TZ };
    TestBed.configureTestingModule({
      providers: [
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialogRef, useValue: { close } },
      ],
    });
    fixture = TestBed.createComponent(FiltersDrawer);
    element = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  }

  const button = (label: string) =>
    [...element.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!;

  const defaults = () => parseDashboardQuery(convertToParamMap({}), BROWSER_TZ);
  const changed = (): DashboardQuery => ({ ...defaults(), preset: '30d', sources: ['paid_search'], outcomes: ['booked'] });

  it('shows an accessible Filters title', async () => {
    await render(changed());
    expect(element.querySelector('[mat-dialog-title]')?.textContent?.trim()).toBe('Filters');
  });

  it('edits change the draft but not the query it was opened with', async () => {
    const original = changed();
    await render(original);
    const box = [...element.querySelectorAll('mat-checkbox')].find((c) => c.textContent?.trim() === 'Missed')!;
    box.querySelector('input')!.click();
    await fixture.whenStable();
    expect(original.outcomes).toEqual(['booked']);
    button('Apply').click();
    expect(close).toHaveBeenCalledWith({ ...original, outcomes: ['booked', 'missed'] });
  });

  it('Apply closes the dialog with the draft', async () => {
    await render(changed());
    button('Apply').click();
    expect(close).toHaveBeenCalledWith(changed());
  });

  it('Clear all resets the draft to the defaults, applied only on Apply', async () => {
    await render(changed());
    button('Clear all').click();
    expect(close).not.toHaveBeenCalled();
    button('Apply').click();
    expect(close).toHaveBeenCalledWith(defaults());
  });

  it('the close button closes without a result', async () => {
    await render(changed());
    (element.querySelector('button[aria-label="Close filters"]') as HTMLButtonElement).click();
    expect(close).toHaveBeenCalledWith();
  });
});

// The other tests stub MatDialogRef; this one opens the drawer the way the page does, so the dialog's own
// Escape handling and title labelling are what is being checked (NFR-5, accessibility).
describe('FiltersDrawer opened through MatDialog', () => {
  it('closes on Escape without a result, and the dialog is labelled by the visible title', async () => {
    TestBed.configureTestingModule({});
    const dialog = TestBed.inject(MatDialog);
    const data: FiltersDrawerData = { query: parseDashboardQuery(convertToParamMap({}), BROWSER_TZ), meta: META, browserTz: BROWSER_TZ };
    const ref = dialog.open<FiltersDrawer, FiltersDrawerData, DashboardQuery>(FiltersDrawer, { data });
    const closed = vi.fn();
    ref.afterClosed().subscribe(closed);
    await TestBed.inject(ApplicationRef).whenStable();

    const container = TestBed.inject(OverlayContainer).getContainerElement();
    const panel = container.querySelector('[role="dialog"]')!;
    const title = container.querySelector('[mat-dialog-title]')!;
    expect(title.textContent?.trim()).toBe('Filters');
    expect(title.id).not.toBe('');
    expect(panel.getAttribute('aria-labelledby')).toBe(title.id);

    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    // afterClosed fires once the leave animation ends.
    await vi.waitFor(() => expect(closed).toHaveBeenCalledWith(undefined));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });
});
