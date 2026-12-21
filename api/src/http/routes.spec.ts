import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from './app.js';
import { bootTestEngine } from '../../test/helpers.js';

const app = () => request(createApp(bootTestEngine().deps));
const base = '/api/v1/metrics/outcomes-by-source';

describe('GET /api/v1/meta', () => {
  it('returns reference data and a full response meta', async () => {
    const res = await app().get('/api/v1/meta');
    expect(res.status).toBe(200);
    expect(res.body.data.channels).toHaveLength(6);
    expect(res.body.data.campaigns).toHaveLength(12);
    expect(res.body.data.dataset).toEqual({ firstCallAt: '2026-09-01T12:08:16Z', lastCallAt: '2026-09-01T16:07:19Z' });
    expect(res.body.data.dataQuality).toEqual({ rowsRead: 9, rowsRejected: {} });
    expect(res.body.data.replay).toEqual({ start: '2026-09-01T14:30:00Z', speed: 60 });
    for (const k of ['asOf', 'dataNow', 'replayEpoch', 'seq', 'provisionalFrom', 'replayState']) {
      expect(res.body.meta).toHaveProperty(k);
    }
    expect(res.body.meta.replayEpoch).toBe(1);
  });
});

describe('GET /api/v1/metrics/outcomes-by-source', () => {
  it('returns 200 with totals', async () => {
    const res = await app().get(`${base}?tz=America/New_York`);
    expect(res.status).toBe(200);
    expect(res.body.data.totals.level).toBe('total');
    expect(res.body.data.tz).toBe('America/New_York');
  });

  it('accepts repeated source/outcome and explicit range, ignores unknown keys', async () => {
    const res = await app().get(
      `${base}?from=2026-09-01T00:00:00Z&to=2026-09-02T00:00:00Z&source=paid_search&source=social/cmp_04&outcome=booked&q=a&zzz=1`,
    );
    expect(res.status).toBe(200);
    expect(res.body.data.from).toBe('2026-09-01T00:00:00.000Z');
  });

  const bad: [string, string, string][] = [
    ['from=banana&to=2026-10-29T00:00:00Z', 'from', 'unparseable from'],
    ['to=banana&from=2026-10-29T00:00:00Z', 'to', 'unparseable to'],
    ['tz=Mars/Base', 'tz', 'unknown zone'],
    ['source=tv', 'source', 'unknown source'],
    ['source=paid_search,social', 'source', 'comma-joined source'],
    ['outcome=won', 'outcome', 'unknown outcome'],
    ['from=2026-10-29T00:00:00Z', 'to', 'from without to'],
    ['to=2026-10-29T00:00:00Z', 'from', 'to without from'],
    ['from=2026-10-30T00:00:00Z&to=2026-10-29T00:00:00Z', 'from', 'from after to'],
    ['preset=90d', 'preset', 'unknown preset'],
    [`q=${'x'.repeat(101)}`, 'q', 'q too long'],
  ];
  it.each(bad)('400 for %s names %s (%s)', async (qs, name) => {
    const res = await app().get(`${base}?${qs}`);
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body.invalidParams[0].name).toBe(name);
    expect(res.body.status).toBe(400);
  });
});

describe('GET /api/v1/metrics/volume', () => {
  it('defaults to day and accepts hour', async () => {
    const day = await app().get('/api/v1/metrics/volume?tz=UTC');
    expect(day.status).toBe(200);
    expect(day.body.data.interval).toBe('day');
    const hour = await app().get('/api/v1/metrics/volume?interval=hour&from=2026-09-01T00:00:00Z&to=2026-09-01T06:00:00Z');
    expect(hour.status).toBe(200);
    expect(hour.body.data.buckets).toHaveLength(6);
  });

  it('400 for interval=week naming interval', async () => {
    const res = await app().get('/api/v1/metrics/volume?interval=week');
    expect(res.status).toBe(400);
    expect(res.body.invalidParams[0].name).toBe('interval');
  });

  it('400 naming to for a range over 366 days, so one request cannot allocate millions of buckets', async () => {
    const res = await app().get('/api/v1/metrics/volume?interval=hour&from=0001-01-01T00:00:00Z&to=9999-12-31T00:00:00Z');
    expect(res.status).toBe(400);
    expect(res.body.invalidParams[0].name).toBe('to');
    expect(res.body.invalidParams[0].reason).toContain('366');
  });

  it('accepts a range of exactly 366 days', async () => {
    const res = await app().get('/api/v1/metrics/volume?from=2025-01-01T00:00:00Z&to=2026-01-02T00:00:00Z');
    expect(res.status).toBe(200);
  });

  it('400 for shared selection errors too', async () => {
    const res = await app().get('/api/v1/metrics/volume?tz=Mars/Base');
    expect(res.status).toBe(400);
    expect(res.body.invalidParams[0].name).toBe('tz');
  });
});

describe('response meta', () => {
  it.each(['/api/v1/meta', base, '/api/v1/metrics/volume'])('%s has dataNow <= asOf', async (path) => {
    const res = await app().get(path);
    expect(Date.parse(res.body.meta.dataNow)).toBeLessThanOrEqual(Date.parse(res.body.meta.asOf));
  });
});
