import { Component, Input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

export const PROVISIONAL_TOOLTIP = 'Outcomes can arrive up to 72 hours after a call, so recent rates tend to read low.';

/**
 * The one keyboard- and touch-reachable home of the provisional-rate explanation (NFR-5, accessibility). It sits once
 * per rate column or KPI tile, so the many rate cells and their badges don't each become a tab stop.
 * The tooltip is the button's description; its name says which metric it is for, so it isn't announced twice.
 * Click shows (never toggles): hover or focus has already opened it, and a toggle would close it again.
 */
@Component({
  selector: 'app-rate-info',
  imports: [MatIconModule, MatTooltipModule],
  template: `
    <button
      type="button"
      class="info"
      [attr.aria-label]="'Why recent ' + metric + ' read low'"
      [matTooltip]="tooltip"
      #tip="matTooltip"
      (click)="tip.show()"
    >
      <mat-icon aria-hidden="true">info</mat-icon>
    </button>
  `,
  styleUrl: './rate-info.scss',
})
export class RateInfo {
  /** What the button explains, so each one has its own name: 'booking rates', 'answer rates'. */
  @Input() metric = 'rates';

  protected readonly tooltip = PROVISIONAL_TOOLTIP;
}
