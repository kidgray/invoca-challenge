import { flattenRows } from './flatten';
import { direct, metrics, paidSearch, social } from './testing';

const keys = (rows: { key: string }[]) => rows.map((r) => r.key);
const rows = [direct, paidSearch, social];

describe('flattenRows', () => {
  it('keeps server order with no sort', () => {
    expect(keys(flattenRows(rows, new Set(), { active: '', direction: '' }))).toEqual(['direct', 'paid_search', 'social']);
  });

  it('sorts by calls descending with children directly after an expanded channel', () => {
    const out = flattenRows(rows, new Set(['paid_search']), { active: 'calls', direction: 'desc' });
    expect(keys(out)).toEqual(['paid_search', 'paid_search/cmp_02', 'paid_search/cmp_01', 'paid_search/none', 'social', 'direct']);
  });

  it('hides the children of a collapsed channel', () => {
    expect(keys(flattenRows(rows, new Set(), { active: 'calls', direction: 'desc' }))).toEqual([
      'paid_search',
      'social',
      'direct',
    ]);
  });

  it('sorts ascending, and sorts children only among themselves', () => {
    const out = flattenRows(rows, new Set(['paid_search', 'social']), { active: 'calls', direction: 'asc' });
    expect(keys(out)).toEqual(['direct', 'social', 'social/cmp_03', 'paid_search', 'paid_search/none', 'paid_search/cmp_01', 'paid_search/cmp_02']);
  });

  it('puts null rates last in both directions', () => {
    const r = [
      metrics('paid_search', 'A', 'channel', 1, { booking: null }),
      metrics('social', 'B', 'channel', 1, { booking: 0.1 }),
      metrics('display', 'C', 'channel', 1, { booking: 0.5 }),
    ];
    expect(keys(flattenRows(r, new Set(), { active: 'bookingRate', direction: 'asc' }))).toEqual(['social', 'display', 'paid_search']);
    expect(keys(flattenRows(r, new Set(), { active: 'bookingRate', direction: 'desc' }))).toEqual(['display', 'social', 'paid_search']);
  });

  it('puts null budget per booking last in both directions', () => {
    const r = [
      metrics('paid_search', 'A', 'channel', 1, { budget: null }),
      metrics('social', 'B', 'channel', 1, { budget: 50 }),
      metrics('display', 'C', 'channel', 1, { budget: 90 }),
    ];
    expect(keys(flattenRows(r, new Set(), { active: 'budgetPerBooking', direction: 'asc' }))).toEqual(['social', 'display', 'paid_search']);
    expect(keys(flattenRows(r, new Set(), { active: 'budgetPerBooking', direction: 'desc' }))).toEqual(['display', 'social', 'paid_search']);
  });

  it('sorts by label for source and by outcome counts', () => {
    expect(keys(flattenRows(rows, new Set(), { active: 'source', direction: 'asc' }))).toEqual([
      'direct',
      'paid_search',
      'social',
    ]);
    expect(keys(flattenRows(rows, new Set(), { active: 'booked', direction: 'desc' }))[0]).toBe('paid_search');
  });
});
