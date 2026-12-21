import { AfterViewChecked, Component, EventEmitter, HostBinding, Input, Output } from '@angular/core';
import type { ActivityEntryDto } from '@contracts/api.js';
import { CHANNEL_LABELS, type CallDto } from '@contracts/domain.js';
import type { Loadable } from '../../services/dashboard-data.service';
import type { FeedState } from '../../services/feed-reducer';
import { WidgetState } from '../widget-state/widget-state';
import { formatDuration, formatRelative, formatUsd, OUTCOME_LABELS } from '../../services/format';

// design §7.3: the live feed of call changes under the current filters.
@Component({
  selector: 'app-activity-feed',
  imports: [WidgetState],
  templateUrl: './activity-feed.html',
  styleUrl: './activity-feed.scss',
})
export class ActivityFeed implements AfterViewChecked {
  @Input({ required: true }) feed!: Loadable<FeedState>;
  @Input({ required: true }) tz!: string;
  @Input({ required: true }) asOf!: string;
  @Output() retry = new EventEmitter<void>();
  /** The high-water seq the view has drawn (design §5.1), emitted once per change. */
  @Output() rendered = new EventEmitter<number>();
  private lastRendered: number | null = null;

  @HostBinding('attr.data-testid') readonly testid = 'activity-feed';

  ngAfterViewChecked(): void {
    if (this.feed.state !== 'loaded' || this.feed.value.highWater === this.lastRendered) return;
    this.lastRendered = this.feed.value.highWater;
    this.rendered.emit(this.lastRendered);
  }

  protected text(e: ActivityEntryDto): string {
    const c = e.call;
    if (e.kind === 'outcome_arrived') {
      const revenue = c.outcome === 'booked' && c.revenueUsd !== null ? `, ${formatUsd(c.revenueUsd)}` : '';
      return `Outcome arrived · call from ${formatRelative(c.startedAt, this.asOf)} → ${OUTCOME_LABELS[c.outcome]}${revenue}`;
    }
    return `${e.kind === 'new_call' ? 'New call' : 'Call updated'} · ${source(c)} · ${c.locationName} · ${formatDuration(c.durationSeconds)} · ${OUTCOME_LABELS[c.outcome]}`;
  }
}

function source(c: CallDto): string {
  return c.campaignName === null ? CHANNEL_LABELS[c.channel] : `${CHANNEL_LABELS[c.channel]} › ${c.campaignName}`;
}
