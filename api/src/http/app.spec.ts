import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from './app.js';
import { bootTestEngine } from '../../test/helpers.js';

describe('createApp', () => {
  it('GET /healthz returns 200 {status:"ok"}', async () => {
    const res = await request(createApp(bootTestEngine().deps)).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('unknown routes return 404 problem+json', async () => {
    const res = await request(createApp(bootTestEngine().deps)).get('/nope');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body).toMatchObject({ status: 404, title: 'Not Found' });
  });

  it('unexpected errors return a 500 problem+json without leaking the message', async () => {
    const { deps } = bootTestEngine();
    const broken = { ...deps, engine: { ...deps.engine, snapshot: () => { throw new Error('secret-internal-detail'); } } };
    const res = await request(createApp(broken)).get('/api/v1/meta');
    expect(res.status).toBe(500);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body).toMatchObject({ status: 500, title: 'Internal Server Error' });
    expect(res.text).not.toContain('secret-internal-detail');
  });
});
