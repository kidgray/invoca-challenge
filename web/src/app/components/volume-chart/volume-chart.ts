import { AsyncPipe } from '@angular/common';
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleChange, MatButtonToggleModule } from '@angular/material/button-toggle';
import type { VolumeDto } from '@contracts/api.js';
import { OUTCOME_FILTER_VALUES, type OutcomeOrPending } from '@contracts/domain.js';
import { BarChart } from 'echarts/charts';
import { AriaComponent, GridComponent, LegendComponent, MarkAreaComponent, TooltipComponent } from 'echarts/components';
import * as echarts from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { NgxEchartsDirective, provideEchartsCore } from 'ngx-echarts';
import { BehaviorSubject, combineLatest, filter, map } from 'rxjs';
import { formatBucketFull, formatBucketLabel } from '../../services/format';
import { OUTCOME_LABELS } from '../../services/format';
import { buildVolumeOptions } from './chart-options';

// Only what the volume chart draws is bundled.
echarts.use([BarChart, GridComponent, TooltipComponent, LegendComponent, MarkAreaComponent, AriaComponent, CanvasRenderer]);

// The one outcome palette lives in styles.scss as --outcome-* custom properties; the chart reads it from there.
function readOutcomeColors(): Record<OutcomeOrPending, string> {
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(
    OUTCOME_FILTER_VALUES.map((o) => [o, style.getPropertyValue(`--outcome-${o}`).trim()]),
  ) as Record<OutcomeOrPending, string>;
}

// design §7.2: call volume over time, stacked by outcome, with a table view of the same numbers (NFR-5).
@Component({
  selector: 'app-volume-chart',
  imports: [AsyncPipe, MatButtonModule, MatButtonToggleModule, NgxEchartsDirective],
  providers: [provideEchartsCore({ echarts })],
  templateUrl: './volume-chart.html',
  styleUrl: './volume-chart.scss',
})
export class VolumeChart {
  private readonly volume$ = new BehaviorSubject<VolumeDto | null>(null);

  @Input({ required: true }) set volume(value: VolumeDto) {
    this.volume$.next(value);
  }
  @Input() interval: 'hour' | 'day' = 'day';
  @Output() intervalChange = new EventEmitter<'hour' | 'day'>();
  /** The chart has finished drawing (ECharts' `finished` event). */
  @Output() rendered = new EventEmitter<void>();

  protected readonly outcomes = OUTCOME_FILTER_VALUES;
  protected readonly outcomeLabels = OUTCOME_LABELS;
  protected readonly tableView$ = new BehaviorSubject(false);

  protected readonly vm$ = this.volume$.pipe(
    filter((v): v is VolumeDto => v !== null),
    map((v) => ({
      options: buildVolumeOptions(v, readOutcomeColors()),
      interval: v.interval,
      rows: v.buckets.map((b) => ({ ...b, label: v.interval === 'hour' ? formatBucketFull(b.start, v.tz) : formatBucketLabel(b.start, v.tz, v.interval) })),
    })),
  );

  protected readonly view$ = combineLatest([this.vm$, this.tableView$]).pipe(
    map(([vm, table]) => ({ ...vm, table })),
  );

  protected onInterval(event: MatButtonToggleChange): void {
    if (event.value !== this.interval) this.intervalChange.emit(event.value);
  }
}
