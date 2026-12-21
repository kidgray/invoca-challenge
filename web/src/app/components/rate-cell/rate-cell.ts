import { Component, Input } from '@angular/core';
import type { RateDto } from '@contracts/api.js';
import { formatPercent } from '../../services/format';

@Component({
  selector: 'app-rate-cell',
  templateUrl: './rate-cell.html',
  styleUrl: './rate-cell.scss',
})
export class RateCell {
  @Input({ required: true }) rate!: RateDto;

  protected readonly formatPercent = formatPercent;

  // design §10.3-10.4: the interval is also text, so it is never colour-only. Screen readers read it in the flow
  // of the cell; sighted mouse users get it as the whisker's native title. The cell is not a tab stop.
  protected get interval(): string {
    const r = this.rate;
    return r.value === null ? 'no data' : `95% CI ${formatPercent(r.ciLow)}–${formatPercent(r.ciHigh)}`;
  }
}
