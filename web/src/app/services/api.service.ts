import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { ActivityPageDto, Envelope, MetaDto, OutcomesBySourceDto, VolumeDto } from '@contracts/api.js';
import { Observable } from 'rxjs';

type Params = Record<string, string | string[]>;
const BASE = '/api/v1';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  meta(): Observable<Envelope<MetaDto>> {
    return this.http.get<Envelope<MetaDto>>(`${BASE}/meta`);
  }

  outcomesBySource(params: Params): Observable<Envelope<OutcomesBySourceDto>> {
    return this.http.get<Envelope<OutcomesBySourceDto>>(`${BASE}/metrics/outcomes-by-source`, { params: toHttpParams(params) });
  }

  volume(params: Params, interval: 'hour' | 'day'): Observable<Envelope<VolumeDto>> {
    return this.http.get<Envelope<VolumeDto>>(`${BASE}/metrics/volume`, { params: toHttpParams({ ...params, interval }) });
  }

  activity(params: Params, before: number | null, limit?: number): Observable<Envelope<ActivityPageDto>> {
    const extra: Params = {};
    if (before !== null) extra['before'] = String(before);
    if (limit !== undefined) extra['limit'] = String(limit);
    return this.http.get<Envelope<ActivityPageDto>>(`${BASE}/activity`, { params: toHttpParams({ ...params, ...extra }) });
  }

  reload(): Observable<{ replayEpoch: number }> {
    return this.http.post<{ replayEpoch: number }>(`${BASE}/replay/reload`, null);
  }
}

// Arrays become repeated keys (?source=a&source=b).
function toHttpParams(params: Params): HttpParams {
  return new HttpParams({ fromObject: params });
}
