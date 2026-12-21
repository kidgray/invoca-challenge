import { Component } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

export const PROVISIONAL_TOOLTIP = 'Outcomes can arrive up to 72 hours after a call, so recent rates tend to read low.';

/**
 * The one keyboard- and touch-reachable home of the provisional-rate explanation (NFR-6). It sits once
 * per rate column or KPI tile, so the many rate cells and their badges don't each become a tab stop.
 * The tooltip is the button's description; its name says what it is for, so it isn't announced twice.
 */
@Component({
  selector: 'app-rate-info',
  imports: [MatIconModule, MatTooltipModule],
  template: `
    <button
      type="button"
      class="info"
      aria-label="Why recent rates read low"
      [matTooltip]="tooltip"
      #tip="matTooltip"
      (click)="tip.toggle()"
    >
      <mat-icon aria-hidden="true">info</mat-icon>
    </button>
  `,
  styleUrl: './rate-info.scss',
})
export class RateInfo {
  protected readonly tooltip = PROVISIONAL_TOOLTIP;
}
