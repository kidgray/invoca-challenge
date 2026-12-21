import { BreakpointObserver } from '@angular/cdk/layout';
import { AsyncPipe } from '@angular/common';
import { Component, EventEmitter, inject, Input, Output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSortModule, Sort } from '@angular/material/sort';
import { MatTableModule } from '@angular/material/table';
import type { OutcomesBySourceDto, SourceMetrics } from '@contracts/api.js';
import { BehaviorSubject, combineLatest, filter, map } from 'rxjs';
import { OUTCOME_FILTER_VALUES } from '@contracts/domain.js';
import { formatUsd, OUTCOME_LABELS } from '../../services/format';
import { RateCell } from '../rate-cell/rate-cell';
import { RateInfo } from '../rate-info/rate-info';
import { flattenRows } from './flatten';

const ALL_COLUMNS = [
  'source',
  'calls',
  'booked',
  'qualified_lead',
  'not_qualified',
  'missed',
  'voicemail',
  'pending',
  'bookingRate',
  'qualifiedRate',
  'answerRate',
  'revenue',
  'budgetPerBooking',
];
// design §10.4: below 600 px only these stay; the rest are one sideways scroll away.
const NARROW_COLUMNS = ['source', 'calls', 'bookingRate', 'revenue'];

@Component({
  selector: 'app-source-table',
  imports: [AsyncPipe, MatButtonModule, MatIconModule, MatSortModule, MatTableModule, RateCell, RateInfo],
  templateUrl: './source-table.html',
  styleUrl: './source-table.scss',
})
export class SourceTable {
  private readonly data$ = new BehaviorSubject<OutcomesBySourceDto | null>(null);

  @Input({ required: true }) set data(value: OutcomesBySourceDto) {
    this.data$.next(value);
  }

  @Output() readonly clearFilters = new EventEmitter<void>();

  protected readonly expanded$ = new BehaviorSubject<ReadonlySet<string>>(new Set());
  protected readonly sort$ = new BehaviorSubject<Sort>({ active: '', direction: '' });

  protected readonly vm$ = this.data$.pipe(
    filter((d): d is OutcomesBySourceDto => d !== null),
    map((d) => ({ totals: d.totals, empty: d.rows.length === 0 })),
  );

  protected readonly rows$ = combineLatest([
    this.data$.pipe(filter((d): d is OutcomesBySourceDto => d !== null)),
    this.expanded$,
    this.sort$,
  ]).pipe(map(([d, expanded, sort]) => flattenRows(d.rows, expanded, sort)));

  protected readonly displayedColumns$ = inject(BreakpointObserver)
    .observe('(max-width: 599.98px)')
    .pipe(map((state) => (state.matches ? NARROW_COLUMNS : ALL_COLUMNS)));

  protected readonly outcomeColumns = OUTCOME_FILTER_VALUES.map((id) => ({ id, label: OUTCOME_LABELS[id] }));

  protected readonly formatUsd = formatUsd;

  // Keyed on row.key so live refreshes (new objects, same keys) keep DOM rows and focus stable.
  protected trackByKey(_index: number, row: SourceMetrics): string {
    return row.key;
  }

  protected isChannelWithChildren(row: SourceMetrics): boolean {
    return row.level === 'channel' && row.children.length > 0;
  }

  protected toggle(key: string): void {
    const next = new Set(this.expanded$.value);
    if (!next.delete(key)) next.add(key);
    this.expanded$.next(next);
  }
}
