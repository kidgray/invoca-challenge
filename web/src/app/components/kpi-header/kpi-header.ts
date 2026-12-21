import { Component, Input } from '@angular/core';
import type { SourceMetrics } from '@contracts/api.js';
import { formatCount, formatUsd } from '../../services/format';
import { RateCell } from '../rate-cell/rate-cell';
import { RateInfo } from '../rate-info/rate-info';

@Component({
  selector: 'app-kpi-header',
  imports: [RateCell, RateInfo],
  templateUrl: './kpi-header.html',
  styleUrl: './kpi-header.scss',
})
export class KpiHeader {
  @Input({ required: true }) totals!: SourceMetrics;
  // design: the outcome filter narrows counts only, so rates still cover all outcomes.
  @Input() outcomeFilterActive = false;

  protected readonly formatCount = formatCount;
  protected readonly formatUsd = formatUsd;
}
