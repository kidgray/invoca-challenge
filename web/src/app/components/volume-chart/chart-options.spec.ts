import type { VolumeBucketDto, VolumeDto } from '@contracts/api.js';
import { OUTCOME_FILTER_VALUES, type OutcomeOrPending } from '@contracts/domain.js';
import { buildVolumeOptions } from './chart-options';

const colors = Object.fromEntries(OUTCOME_FILTER_VALUES.map((o, i) => [o, `#00000${i}`])) as Record<OutcomeOrPending, string>;

function bucket(day: number, over: Partial<VolumeBucketDto> = {}): VolumeBucketDto {
  const start = new Date(Date.UTC(2026, 9, 23 + day, 4)).toISOString();
  const end = new Date(Date.UTC(2026, 9, 24 + day, 4)).toISOString();
  return {
    start, end, calls: 10,
    byOutcome: { booked: 3, qualified_lead: 2, not_qualified: 1, missed: 1, voicemail: 1, pending: 2 },
    partial: false, provisional: false, ...over,
  };
}

function volume(over: Partial<VolumeDto> = {}): VolumeDto {
  return {
    interval: 'day', tz: 'America/New_York', from: '', to: '',
    buckets: [0, 1, 2, 3, 4, 5, 6].map((d) => bucket(d, { provisional: d >= 4 })),
    ...over,
  };
}

type Item = number | { value: number; itemStyle?: { decal?: unknown } };
const series = (o: ReturnType<typeof buildVolumeOptions>) => o.series as { name: string; data: Item[]; markArea?: unknown; itemStyle?: { color: string } }[];
const hasDecal = (i: Item) => typeof i !== 'number' && i.itemStyle?.decal !== undefined;

describe('buildVolumeOptions', () => {
  it('puts the legend below the plot with room reserved, so a wrapped legend cannot cover the y-axis name', () => {
    const o = buildVolumeOptions(volume(), colors) as { legend: { top?: unknown; bottom?: number }; grid: { top: number; bottom: number } };
    expect(o.legend.top).toBeUndefined();
    expect(o.legend.bottom).toBe(0);
    expect(o.grid.bottom).toBeGreaterThanOrEqual(56);
    expect(o.grid.top).toBeGreaterThanOrEqual(24);
  });


  it('makes one stacked series per outcome plus pending, 7 points each', () => {
    const s = series(buildVolumeOptions(volume(), colors));
    expect(s.map((x) => x.name)).toEqual(['Booked', 'Qualified lead', 'Not qualified', 'Missed', 'Voicemail', 'Pending']);
    expect(s.every((x) => x.data.length === 7)).toBe(true);
    expect(s[0]!.itemStyle?.color).toBe(colors.booked);
  });

  it('hatches only the provisional buckets, with the specified decal', () => {
    for (const s of series(buildVolumeOptions(volume(), colors))) {
      expect(s.data.map(hasDecal)).toEqual([false, false, false, false, true, true, true]);
    }
    const item = series(buildVolumeOptions(volume(), colors))[0]!.data[6] as { itemStyle: { decal: unknown } };
    expect(item.itemStyle.decal).toEqual({ symbol: 'rect', dashArrayX: [1, 0], dashArrayY: [2, 4], rotation: -Math.PI / 4 });
  });

  it('labels the x axis in the volume time zone', () => {
    const o = buildVolumeOptions(volume(), colors);
    expect((o.xAxis as { data: string[] }).data).toEqual(['Fri Oct 23', 'Sat Oct 24', 'Sun Oct 25', 'Mon Oct 26', 'Tue Oct 27', 'Wed Oct 28', 'Thu Oct 29']);
  });

  it('labels hour buckets as HH:mm', () => {
    const v = volume({ interval: 'hour', buckets: [bucket(0)] });
    expect((buildVolumeOptions(v, colors).xAxis as { data: string[] }).data).toEqual(['00:00']);
  });

  it('marks a partial bucket with a markArea labelled partial, and none otherwise', () => {
    expect(series(buildVolumeOptions(volume(), colors)).some((s) => s.markArea !== undefined)).toBe(false);
    const v = volume();
    v.buckets[6] = bucket(6, { partial: true, provisional: true });
    const area = series(buildVolumeOptions(v, colors)).find((s) => s.markArea !== undefined)!.markArea as { data: { name?: string; xAxis: string }[][] };
    expect(area.data).toHaveLength(1);
    expect(area.data[0]![0]).toMatchObject({ name: 'partial', xAxis: 6 });
    expect(area.data[0]![1]).toMatchObject({ xAxis: 6 });
  });

  it('puts the partial band on the last index of a multi-day hourly range, though labels repeat', () => {
    // A 7-day hourly range is 168 buckets; HH:mm ticks repeat every 24.
    const buckets = Array.from({ length: 168 }, (_, h) => {
      const start = new Date(Date.UTC(2026, 9, 23, 4) + h * 3_600_000).toISOString();
      return { ...bucket(0), start, end: new Date(Date.parse(start) + 3_600_000).toISOString(), partial: h === 167 };
    });
    const o = buildVolumeOptions(volume({ interval: 'hour', buckets }), colors);
    const labels = (o.xAxis as { data: string[] }).data;
    expect(labels[0]).toBe(labels[24]);
    const area = series(o).find((s) => s.markArea !== undefined)!.markArea as { data: { xAxis: number }[][] };
    expect(area.data[0]![0]!.xAxis).toBe(167);
    expect(area.data[0]![1]!.xAxis).toBe(167);
  });

  it('names the full local date and time in the hourly tooltip', () => {
    const v = volume({ interval: 'hour', buckets: [bucket(0), bucket(1)] });
    const tooltip = buildVolumeOptions(v, colors).tooltip as { formatter: (p: unknown) => string };
    const text = tooltip.formatter([{ dataIndex: 1, marker: '', seriesName: 'Booked', value: 3 }]);
    expect(text).toContain('Sat Oct 24, 00:00');
    expect(text).toContain('Booked: <b>3</b>');
  });

  it('turns on aria without automatic decals', () => {
    expect(buildVolumeOptions(volume(), colors).aria).toEqual({ enabled: true, decal: { show: false } });
  });

  it('handles an empty selection', () => {
    const s = series(buildVolumeOptions(volume({ buckets: [] }), colors));
    expect(s).toHaveLength(6);
    expect(s.every((x) => x.data.length === 0)).toBe(true);
  });
});
