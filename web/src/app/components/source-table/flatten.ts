import type { SourceMetrics } from '@contracts/api.js';

export interface SortState {
  active: string;
  direction: 'asc' | 'desc' | '';
}

const OUTCOME_KEYS = ['booked', 'qualified_lead', 'not_qualified', 'missed', 'voicemail', 'pending'] as const;

// Returns the sort value for a column; null means "no value" and always sorts last.
function sortValue(row: SourceMetrics, column: string): string | number | null {
  switch (column) {
    case 'source':
      return row.label;
    case 'calls':
      return row.calls;
    case 'bookingRate':
      return row.bookingRate.value;
    case 'qualifiedRate':
      return row.qualifiedRate.value;
    case 'answerRate':
      return row.answerRate.value;
    case 'revenue':
      return row.revenueUsd;
    case 'budgetPerBooking':
      return row.budgetPerBookingUsd;
    default:
      return (OUTCOME_KEYS as readonly string[]).includes(column)
        ? row.outcomes[column as (typeof OUTCOME_KEYS)[number]]
        : null;
  }
}

function sortRows(rows: SourceMetrics[], sort: SortState): SourceMetrics[] {
  if (!sort.active || !sort.direction) return rows;
  const sign = sort.direction === 'asc' ? 1 : -1;
  // Array.prototype.sort is stable, so ties keep the server order.
  return [...rows].sort((a, b) => {
    const x = sortValue(a, sort.active);
    const y = sortValue(b, sort.active);
    if (x === null && y === null) return 0;
    if (x === null) return 1; // nulls last in both directions (design §10.4)
    if (y === null) return -1;
    if (typeof x === 'string' || typeof y === 'string') return sign * String(x).localeCompare(String(y));
    return sign * (x - y);
  });
}

// design §10.4: channels sort among themselves, and an expanded channel's campaigns
// sort among themselves directly beneath it, so the hierarchy is never broken.
export function flattenRows(
  rows: SourceMetrics[],
  expanded: ReadonlySet<string>,
  sort: SortState,
): SourceMetrics[] {
  const out: SourceMetrics[] = [];
  for (const channel of sortRows(rows, sort)) {
    out.push(channel);
    if (expanded.has(channel.key)) out.push(...sortRows(channel.children, sort));
  }
  return out;
}
