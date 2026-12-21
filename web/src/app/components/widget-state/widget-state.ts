import { Component, EventEmitter, Input, Output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';

// The loading skeleton and the error-with-Retry block every dashboard widget shows while it has no data (NFR-5).
@Component({
  selector: 'app-widget-state',
  imports: [MatButtonModule],
  templateUrl: './widget-state.html',
  styleUrl: './widget-state.scss',
})
export class WidgetState {
  @Input({ required: true }) state!: 'loading' | 'error';
  /** What the widget shows, in the sentence "Couldn't load {what}." */
  @Input({ required: true }) what!: string;
  /** Skeleton height in px, so the page doesn't jump when the widget arrives. */
  @Input() height = 120;
  @Output() retry = new EventEmitter<void>();
}
