const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { openDb } = require('../src/db');
const { createRepository } = require('../src/repository');
const { createApp } = require('../src/app');

let repo;
let app;
beforeEach(() => {
  repo = createRepository(openDb(':memory:'));
  app = createApp({ repo });
});

describe('applications API', () => {
  test('POST validates input', async () => {
    const res = await request(app).post('/api/applications').send({ position: 'QA', status: 'hired' });
    assert.equal(res.status, 400);
    const fields = res.body.details.map((d) => d.field).sort();
    assert.deepEqual(fields, ['company', 'status']);
  });

  test('POST rejects non-http URLs', async () => {
    const res = await request(app).post('/api/applications').send({ company: 'Foo', url: 'javascript:alert(1)' });
    assert.equal(res.status, 400);
  });

  test('full CRUD round trip', async () => {
    const created = await request(app)
      .post('/api/applications')
      .send({ company: 'Foo Corp', position: 'Backend Developer', source: 'linkedin', applied_at: '2026-11-02', url: '' });
    assert.equal(created.status, 201);
    assert.equal(created.body.applied_at, '2026-11-02T00:00:00.000Z');
    assert.equal(created.body.url, null);
    const id = created.body.id;

    const list = await request(app).get('/api/applications?q=foo');
    assert.equal(list.body.length, 1);

    const patched = await request(app).patch(`/api/applications/${id}`).send({ status: 'interview' });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.status, 'interview');
    assert.equal(patched.body.position, 'Backend Developer', 'PATCH must not clear fields it was not given');

    const stats = await request(app).get('/api/stats');
    assert.equal(stats.body.byStatus.interview, 1);

    assert.equal((await request(app).delete(`/api/applications/${id}`)).status, 204);
    assert.equal((await request(app).get(`/api/applications/${id}`)).status, 404);
  });

  test('unknown ids return 404', async () => {
    assert.equal((await request(app).patch('/api/applications/999').send({ status: 'viewed' })).status, 404);
    assert.equal((await request(app).delete('/api/applications/999')).status, 404);
  });

  test('malformed JSON returns 400, not 500', async () => {
    const res = await request(app).post('/api/applications').set('Content-Type', 'application/json').send('{bad');
    assert.equal(res.status, 400);
  });

  test('unknown API routes return JSON 404', async () => {
    const res = await request(app).get('/api/nope');
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'Not found');
  });
});

describe('sync endpoint', () => {
  test('returns 503 when IMAP is not configured', async () => {
    const res = await request(app).post('/api/sync');
    assert.equal(res.status, 503);
  });

  test('runs the sync function and returns its summary', async () => {
    const summary = { scanned: 3, created: 1, updated: 1, recorded: 0, duplicate: 0, ignored: 1 };
    const withSync = createApp({ repo, sync: async () => summary });
    const res = await request(withSync).post('/api/sync');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, summary);
  });
});

test('serves the dashboard with security headers', async () => {
  const res = await request(app).get('/');
  assert.equal(res.status, 200);
  assert.match(res.text, /applytrack/);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['x-powered-by'], undefined);
});
