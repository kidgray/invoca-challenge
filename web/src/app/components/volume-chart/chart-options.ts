import type { VolumeDto } from '@contracts/api.js';
import { OUTCOME_FILTER_VALUES, type OutcomeOrPending } from '@contracts/domain.js';
import type { EChartsOption } from 'echarts';
import { formatBucketFull, formatBucketLabel } from '../../services/format';

// design §7.2: provisional buckets are hatched so a recent, still-filling bar is not read as final.
const provisionalDecal = () => ({ symbol: 'rect' as const, dashArrayX: [1, 0], dashArrayY: [2, 4], rotation: -Math.PI / 4 });
export const OUTCOME_LABELS: Record<OutcomeOrPending, string> = {
  booked: 'Booked',
  qualified_lead: 'Qualified lead',
  not_qualified: 'Not qualified',
  missed: 'Missed',
  voicemail: 'Voicemail',
  pending: 'Pending',
};
const SURFACE = '#ffffff';

export function buildVolumeOptions(volume: VolumeDto, colors: Record<OutcomeOrPending, string>): EChartsOption {
  const labels = volume.buckets.map((b) => formatBucketLabel(b.start, volume.tz, volume.interval));
  // A partial bucket ends after dataNow, so its bar is still growing (design §3.1).
  // Tick labels repeat across days in the hourly view, so the tooltip names the full local date and time.
  const fullLabels = volume.buckets.map((b, i) => (volume.interval === 'hour' ? formatBucketFull(b.start, volume.tz) : labels[i]!));
  // Addressed by index: a category string resolves to its first match, and hourly labels repeat.
  const partialAreas = volume.buckets.flatMap((b, i): [{ name: string; xAxis: number }, { xAxis: number }][] =>
    b.partial ? [[{ name: 'partial', xAxis: i }, { xAxis: i }]] : [],
  );

  return {
    aria: { enabled: true, decal: { show: false } },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params) => {
        const items = (Array.isArray(params) ? params : [params]) as { dataIndex: number; marker: string; seriesName: string; value: number }[];
        const rows = items.map((p) => `${p.marker} ${p.seriesName}: <b>${p.value}</b>`);
        return [fullLabels[items[0]?.dataIndex ?? 0] ?? '', ...rows].join('<br/>');
      },
    },
    legend: { top: 0, data: OUTCOME_FILTER_VALUES.map((o) => OUTCOME_LABELS[o]) },
    grid: { top: 40, left: 8, right: 8, bottom: 8, containLabel: true },
    xAxis: { type: 'category', data: labels },
    yAxis: { type: 'value', name: 'Calls', minInterval: 1 },
    series: OUTCOME_FILTER_VALUES.map((outcome, s) => ({
      name: OUTCOME_LABELS[outcome],
      type: 'bar' as const,
      stack: 'calls',
      itemStyle: { color: colors[outcome], borderColor: SURFACE, borderWidth: 1 },
      data: volume.buckets.map((b) => {
        const value = b.byOutcome[outcome];
        return b.provisional ? { value, itemStyle: { decal: provisionalDecal() } } : value;
      }),
      ...(s === 0 && partialAreas.length > 0
        ? { markArea: { silent: true, itemStyle: { color: 'rgba(120, 120, 120, 0.12)' }, label: { color: '#555', position: 'insideTop' as const }, data: partialAreas } }
        : {}),
    })),
  };
}
