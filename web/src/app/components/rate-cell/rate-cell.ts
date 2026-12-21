import { Component, Input } from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { RateDto } from '@contracts/api.js';
import { formatPercent } from '../../services/format';

@Component({
  selector: 'app-rate-cell',
  imports: [MatTooltipModule],
  templateUrl: './rate-cell.html',
  styleUrl: './rate-cell.scss',
})
export class RateCell {
  @Input({ required: true }) rate!: RateDto;

  protected readonly provisionalTooltip =
    'Outcomes can arrive up to 72 hours after a call, so recent rates tend to read low.';
  protected readonly formatPercent = formatPercent;

  // design §6: one string serves as both tooltip and accessible name, so the interval is never colour-only.
  protected get label(): string {
    const r = this.rate;
    if (r.value === null) return `— (no data), n = ${r.n}`;
    return `${formatPercent(r.value)} (95% CI ${formatPercent(r.ciLow)}–${formatPercent(r.ciHigh)}), n = ${r.n}`;
  }
}
