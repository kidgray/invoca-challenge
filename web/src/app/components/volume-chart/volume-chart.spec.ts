import { Directive, EventEmitter, Input, Output } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { VolumeBucketDto, VolumeDto } from '@contracts/api.js';
import { NgxEchartsDirective } from 'ngx-echarts';
import { VolumeChart } from './volume-chart';

// The test DOM has no canvas or ResizeObserver; chart-options.spec.ts covers what is drawn.
@Directive({ selector: '[echarts]' })
class EchartsStub {
  @Input() options: unknown;
  @Input() autoResize = false;
  @Output() chartFinished = new EventEmitter<unknown>();
}

function bucket(day: number): VolumeBucketDto {
  return {
    start: new Date(Date.UTC(2026, 9, 23 + day, 4)).toISOString(),
    end: new Date(Date.UTC(2026, 9, 24 + day, 4)).toISOString(),
    calls: 10,
    byOutcome: { booked: 3, qualified_lead: 2, not_qualified: 1, missed: 1, voicemail: 1, pending: 2 },
    partial: false,
    provisional: day >= 4,
  };
}
const volume: VolumeDto = { interval: 'day', tz: 'America/New_York', from: '', to: '', buckets: [0, 1, 2, 3, 4, 5, 6].map(bucket) };

describe('VolumeChart', () => {
  beforeEach(() => {
    TestBed.overrideComponent(VolumeChart, { remove: { imports: [NgxEchartsDirective] }, add: { imports: [EchartsStub] } });
  });

  async function render(interval: 'hour' | 'day' = 'day') {
    const fixture = TestBed.createComponent(VolumeChart);
    fixture.componentInstance.volume = volume;
    fixture.componentInstance.interval = interval;
    await fixture.whenStable();
    return fixture;
  }
  const buttons = (el: HTMLElement) => [...el.querySelectorAll<HTMLButtonElement>('button')];
  const byText = (el: HTMLElement, text: string) => buttons(el).find((b) => b.textContent?.trim() === text)!;

  it('shows the chart by default, not the table', async () => {
    const el: HTMLElement = (await render()).nativeElement;
    expect(el.querySelector('[echarts]')).not.toBeNull();
    expect(el.querySelector('table')).toBeNull();
  });

  it('explains the hatched provisional bars under the chart, and only in chart view (design §4.3)', async () => {
    const fixture = await render();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.legend-note')?.textContent).toContain('Hatched bars: provisional');
    byText(el, 'View as table').click();
    await fixture.whenStable();
    expect(el.querySelector('.legend-note')).toBeNull();
  });

  it('emits rendered when the chart reports it has finished drawing', async () => {
    const fixture = await render();
    let count = 0;
    fixture.componentInstance.rendered.subscribe(() => count++);
    const stub = fixture.debugElement.query((d) => d.attributes['echarts'] !== undefined).injector.get(EchartsStub);
    stub.chartFinished.emit({});
    expect(count).toBe(1);
  });

  it('toggles to a table of the buckets with 7 rows, and back', async () => {
    const fixture = await render();
    const el: HTMLElement = fixture.nativeElement;
    byText(el, 'View as table').click();
    await fixture.whenStable();
    expect(el.querySelectorAll('tbody tr')).toHaveLength(7);
    expect(el.querySelector('tbody tr')?.textContent).toContain('Fri Oct 23');
    expect(el.querySelector('[echarts]')).toBeNull();
    byText(el, 'View as chart').click();
    await fixture.whenStable();
    expect(el.querySelector('table')).toBeNull();
  });

  it('marks provisional buckets in the table', async () => {
    const fixture = await render();
    const el: HTMLElement = fixture.nativeElement;
    byText(el, 'View as table').click();
    await fixture.whenStable();
    const rows = [...el.querySelectorAll('tbody tr')];
    expect(rows.map((r) => r.textContent?.includes('provisional'))).toEqual([false, false, false, false, true, true, true]);
  });

  it('stays in table view when new data arrives, with hourly rows carrying the date', async () => {
    const fixture = await render();
    const el: HTMLElement = fixture.nativeElement;
    byText(el, 'View as table').click();
    await fixture.whenStable();
    fixture.componentInstance.volume = { ...volume, interval: 'hour', buckets: volume.buckets.slice(0, 2) };
    await fixture.whenStable();
    expect(el.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(el.querySelector('tbody th')?.textContent).toContain('Fri Oct 23, 00:00');
    expect(el.querySelector('caption')?.textContent).toContain('per hour');
  });

  it('emits intervalChange("hour") when Hourly is clicked', async () => {
    const fixture = await render();
    const emitted: string[] = [];
    fixture.componentInstance.intervalChange.subscribe((v) => emitted.push(v));
    byText(fixture.nativeElement, 'Hourly').click();
    expect(emitted).toEqual(['hour']);
  });

  it('does not emit when the already-selected interval is clicked', async () => {
    const fixture = await render();
    const emitted: string[] = [];
    fixture.componentInstance.intervalChange.subscribe((v) => emitted.push(v));
    byText(fixture.nativeElement, 'Daily').click();
    expect(emitted).toEqual([]);
  });
});
