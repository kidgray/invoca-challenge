import { Component, EventEmitter, HostBinding, Input, Output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import type { ResponseMeta } from '@contracts/api.js';
import { formatDateTime } from '../../services/format';
import type { ConnectionStatus } from '../../services/live-stream.service';

const CONNECTION_LABELS: Record<ConnectionStatus, string> = { live: 'Live', reconnecting: 'Reconnecting', offline: 'Offline' };

// design §3.4: replay status, connection state and the RELOAD DATA SET button.
@Component({
  selector: 'app-replay-control',
  imports: [MatButtonModule],
  templateUrl: './replay-control.html',
  styleUrl: './replay-control.scss',
})
export class ReplayControl {
  @Input() meta: ResponseMeta | null = null;
  @Input() speed = 60;
  @Input({ required: true }) tz!: string;
  @Input({ required: true }) connection!: ConnectionStatus;
  @Input() busy = false;
  @Output() reload = new EventEmitter<void>();

  @HostBinding('attr.data-testid') readonly testid = 'replay-control';

  // The end-to-end test waits on this attribute to tell that a reload has taken effect.
  @HostBinding('attr.data-replay-epoch') get epoch(): number | null {
    return this.meta?.replayEpoch ?? null;
  }

  protected get status(): string {
    const m = this.meta;
    if (m === null) return '';
    if (m.replayState === 'finished') return `Replay finished · calls through ${formatDateTime(m.dataNow, this.tz)}`;
    // asOf equals dataNow while calls are still arriving; once it runs past the last call only late outcomes remain.
    if (m.asOf > m.dataNow) return `Replaying late outcomes · calls through ${formatDateTime(m.dataNow, this.tz)}`;
    return `Replaying · as of ${formatDateTime(m.asOf, this.tz)} · ${this.speed}×`;
  }

  protected get connectionLabel(): string {
    return CONNECTION_LABELS[this.connection];
  }
}
