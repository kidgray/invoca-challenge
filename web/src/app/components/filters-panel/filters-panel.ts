import { AsyncPipe } from '@angular/common';
import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, ViewChild } from '@angular/core';
import { provideNativeDateAdapter } from '@angular/material/core';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDatepickerModule, MatEndDate, MatStartDate } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import type { MetaDto } from '@contracts/api.js';
import { OUTCOME_FILTER_VALUES, type Channel, type OutcomeOrPending } from '@contracts/domain.js';
import type { SourceKey } from '@contracts/selection.js';
import { DateTime } from 'luxon';
import { BehaviorSubject } from 'rxjs';
import type { DashboardQuery, Preset } from '../../services/dashboard-query';
import { OUTCOME_LABELS } from '../../services/format';

interface CampaignView { key: SourceKey; label: string; checked: boolean }
interface ChannelView {
  key: Channel;
  label: string;
  checked: boolean;
  indeterminate: boolean;
  campaigns: CampaignView[];
}
interface ZoneOption { value: string; label: string }

let nextPanelId = 0;

const PRESET_CHOICES: { value: Preset; label: string }[] = [
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '60d', label: 'Last 60 days' },
];

/** A local calendar day as a `Date` at local midnight, which is what the native date adapter works in. */
function localDate(iso: string, tz: string): Date {
  const d = DateTime.fromISO(iso, { zone: 'utc' }).setZone(tz);
  return new Date(d.year, d.month - 1, d.day);
}

function parseDay(day: string | null): Date | null {
  if (!day) return null;
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

// Local getters on purpose: toISOString() would shift the picked day to UTC.
function formatDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Presentational filter controls, shared by the desktop sidebar and the narrow-screen drawer (design §7.1, §9). */
@Component({
  selector: 'app-filters-panel',
  imports: [AsyncPipe, MatButtonToggleModule, MatCheckboxModule, MatDatepickerModule, MatFormFieldModule, MatSelectModule],
  providers: [provideNativeDateAdapter()],
  templateUrl: './filters-panel.html',
  styleUrl: './filters-panel.scss',
})
export class FiltersPanel implements OnChanges {
  @Input({ required: true }) value!: DashboardQuery;
  @Input() meta: MetaDto | null = null;
  @Input({ required: true }) browserTz!: string;
  @Output() readonly valueChange = new EventEmitter<DashboardQuery>();

  // Resolved only while Custom is open; the dates are read when a field emits dateChange.
  @ViewChild(MatStartDate) private startInput?: MatStartDate<Date>;
  @ViewChild(MatEndDate) private endInput?: MatEndDate<Date>;

  // Unique per instance: the sidebar and the drawer can be in the document together.
  protected readonly hintId = `outcome-hint-${nextPanelId++}`;
  protected readonly presetChoices = PRESET_CHOICES;
  protected readonly outcomeChoices = OUTCOME_FILTER_VALUES.map((value) => ({ value, label: OUTCOME_LABELS[value] }));

  /** The Custom toggle is local until both dates are picked, so choosing it alone changes nothing in the query. */
  protected readonly customOpen$ = new BehaviorSubject(false);

  // View data derived in ngOnChanges: a synchronous hook inside change detection, so no subscribe is needed.
  protected channels: ChannelView[] = [];
  protected zones: ZoneOption[] = [];
  protected rangeStart: Date | null = null;
  protected rangeEnd: Date | null = null;
  protected minDate: Date | null = null;
  protected maxDate: Date | null = null;

  ngOnChanges(changes: SimpleChanges): void {
    const hasRange = !!(this.value.from && this.value.to);
    if (hasRange) this.customOpen$.next(true);
    else if (changes['value']?.previousValue?.from) this.customOpen$.next(false);

    this.rangeStart = parseDay(this.value.from);
    this.rangeEnd = parseDay(this.value.to);
    this.minDate = this.meta ? localDate(this.meta.dataset.firstCallAt, this.value.tz) : null;
    this.maxDate = this.meta ? localDate(this.meta.dataset.lastCallAt, this.value.tz) : null;
    this.channels = this.buildChannels();
    this.zones = this.buildZones();
  }

  protected selectedPreset(custom: boolean | null): Preset | 'custom' {
    return custom ? 'custom' : this.value.preset;
  }

  protected chooseRange(choice: Preset | 'custom'): void {
    if (choice === 'custom') {
      this.customOpen$.next(true);
      return;
    }
    this.customOpen$.next(false);
    this.patch({ preset: choice, from: null, to: null });
  }

  protected rangePicked(): void {
    const start = this.startInput?.value;
    const end = this.endInput?.value;
    if (start && end) this.patch({ from: formatDay(start), to: formatDay(end) });
  }

  protected toggleChannel(channel: ChannelView, checked: boolean): void {
    this.patch({ sources: this.withChannelKeys(channel.key, checked ? [channel.key] : []) });
  }

  protected toggleCampaign(channel: ChannelView, campaign: CampaignView, checked: boolean): void {
    const all = channel.campaigns.map((c) => c.key);
    const present = new Set(channel.campaigns.filter((c) => c.checked).map((c) => c.key));
    if (checked) present.add(campaign.key);
    else present.delete(campaign.key);
    // Every campaign ticked is the same selection as the channel itself, so collapse to the channel key.
    const keys = present.size === all.length ? [channel.key] : all.filter((k) => present.has(k));
    this.patch({ sources: this.withChannelKeys(channel.key, keys) });
  }

  protected toggleOutcome(outcome: OutcomeOrPending, checked: boolean): void {
    const selected = new Set(this.value.outcomes);
    if (checked) selected.add(outcome);
    else selected.delete(outcome);
    this.patch({ outcomes: OUTCOME_FILTER_VALUES.filter((o) => selected.has(o)) });
  }

  protected setTimezone(tz: string): void {
    this.patch({ tz });
  }

  protected patch(changes: Partial<DashboardQuery>): void {
    this.valueChange.emit({ ...this.value, ...changes });
  }

  /** Replaces whatever the selection holds for one channel (its key and campaign keys) with `keys`. */
  private withChannelKeys(channel: Channel, keys: SourceKey[]): SourceKey[] {
    const others = this.value.sources.filter((s) => s !== channel && !s.startsWith(`${channel}/`));
    return [...others, ...keys];
  }

  private buildChannels(): ChannelView[] {
    if (!this.meta) return [];
    const selected = new Set(this.value.sources);
    return this.meta.channels.map(({ key, label }) => {
      const channelKey = key;
      const entries = [
        ...this.meta!.campaigns.filter((c) => c.channel === key).map((c) => ({ key: `${key}/${c.campaignId}`, label: c.name })),
        { key: `${key}/none`, label: 'No campaign' },
      ];
      const wholeChannel = selected.has(channelKey);
      const campaigns = entries.map((e) => ({ ...e, checked: wholeChannel || selected.has(e.key) }));
      const ticked = campaigns.filter((c) => c.checked).length;
      const all = ticked === campaigns.length;
      return { key, label, checked: all, indeterminate: !all && ticked > 0, campaigns };
    });
  }

  /** Browser zone first, then the distinct office zones, then UTC; a zone is listed once. */
  private buildZones(): ZoneOption[] {
    const zones: ZoneOption[] = [{ value: this.browserTz, label: `Browser (${this.browserTz})` }];
    const seen = new Set(zones.map((z) => z.value));
    const offices = [...new Set((this.meta?.locations ?? []).map((l) => l.timezone))].sort();
    for (const tz of [...offices, 'UTC']) {
      if (!seen.has(tz)) {
        seen.add(tz);
        zones.push({ value: tz, label: tz });
      }
    }
    // A zone chosen via the URL must stay visible in the select even if it is not on offer.
    if (!seen.has(this.value.tz)) zones.push({ value: this.value.tz, label: this.value.tz });
    return zones;
  }
}
