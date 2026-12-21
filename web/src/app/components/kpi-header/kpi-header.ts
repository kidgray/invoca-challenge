import { Component, Input } from '@angular/core';
import type { SourceMetrics } from '@contracts/api.js';
import { formatUsd } from '../../services/format';
import { RateCell } from '../rate-cell/rate-cell';

@Component({
  selector: 'app-kpi-header',
  imports: [RateCell],
  templateUrl: './kpi-header.html',
  styleUrl: './kpi-header.scss',
})
export class KpiHeader {
  @Input({ required: true }) totals!: SourceMetrics;
  // design: the outcome filter narrows counts only, so rates still cover all outcomes.
  @Input() outcomeFilterActive = false;

  protected readonly formatUsd = formatUsd;
}
