const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('../src/db');
const { createRepository, normalizeCompany } = require('../src/repository');
const { parseAndClassify } = require('../src/mail');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name));

let repo;
beforeEach(() => {
  repo = createRepository(openDb(':memory:'));
});

describe('CRUD', () => {
  test('create, read, update with history, delete', () => {
    const created = repo.create({ company: 'Foo Corp', position: 'Backend Developer', source: 'linkedin' });
    assert.equal(created.status, 'applied');
    assert.equal(created.events.length, 1);

    const updated = repo.update(created.id, { status: 'interview', notes: 'Tech test on Friday' });
    assert.equal(updated.status, 'interview');
    assert.equal(updated.notes, 'Tech test on Friday');
    assert.deepEqual(updated.events.map((e) => e.status), ['applied', 'interview']);

    assert.equal(repo.remove(created.id), true);
    assert.equal(repo.get(created.id), null);
    assert.equal(repo.remove(created.id), false);
  });

  test('list filters by status, source and text', () => {
    repo.create({ company: 'Foo Corp', position: 'QA Engineer', source: 'glints' });
    repo.create({ company: 'Bar Ltd', position: 'Backend Developer', source: 'kalibrr', status: 'interview' });
    assert.equal(repo.list({ status: 'interview' }).length, 1);
    assert.equal(repo.list({ source: 'glints' })[0].company, 'Foo Corp');
    assert.equal(repo.list({ q: 'backend' })[0].company, 'Bar Ltd');
  });
});

describe('normalizeCompany', () => {
  test('ignores legal suffixes, case and punctuation', () => {
    assert.equal(normalizeCompany('PT. Contoh Teknologi Nusantara Tbk'), 'contoh teknologi nusantara');
    assert.equal(normalizeCompany('Contoh Teknologi Nusantara'), 'contoh teknologi nusantara');
  });
});

describe('ingest', () => {
  const ingestFile = async (name) => repo.ingest(await parseAndClassify(fixture(name)));

  test('follows one application from applied to viewed', async () => {
    assert.equal(await ingestFile('jobstreet-applied.eml'), 'created');
    assert.equal(await ingestFile('jobstreet-viewed.eml'), 'updated');
    const [app] = repo.list();
    assert.equal(app.company, 'PT Contoh Teknologi Nusantara');
    assert.equal(app.status, 'viewed');
    assert.equal(repo.get(app.id).events.length, 2);
  });

  test('is idempotent by Message-ID', async () => {
    await ingestFile('jobstreet-applied.eml');
    assert.equal(await ingestFile('jobstreet-applied.eml'), 'duplicate');
    assert.equal(repo.list().length, 1);
  });

  test('matches a manual entry even when the legal prefix differs', async () => {
    repo.create({ company: 'Contoh Teknologi Nusantara', position: 'Backend Developer', source: 'jobstreet' });
    assert.equal(await ingestFile('jobstreet-viewed.eml'), 'updated');
    assert.equal(repo.list().length, 1);
  });

  test('fills in a missing position from a later email', async () => {
    await ingestFile('linkedin-applied.eml');
    assert.equal(repo.list()[0].position, null);
    await ingestFile('linkedin-viewed.eml');
    assert.equal(repo.list()[0].position, 'Full Stack Engineer');
  });

  test('keeps different roles at the same company apart', async () => {
    await ingestFile('glints-applied.eml'); // DevOps Engineer
    await ingestFile('glints-rejected.eml'); // Software Engineer
    const apps = repo.list();
    assert.equal(apps.length, 2);
    assert.equal(apps.find((a) => a.position === 'DevOps Engineer').status, 'applied');
    assert.equal(apps.find((a) => a.position === 'Software Engineer').status, 'rejected');
  });

  test('out-of-order emails do not move an application backwards', async () => {
    await ingestFile('kalibrr-offer.eml');
    assert.equal(await ingestFile('kalibrr-interview.eml'), 'recorded');
    const [app] = repo.list();
    assert.equal(app.status, 'offer');
    assert.equal(repo.get(app.id).events.length, 2);
  });
});

test('stats', async () => {
  repo.create({ company: 'A', status: 'applied', applied_at: '2026-11-02T03:00:00.000Z' });
  repo.create({ company: 'B', status: 'viewed', applied_at: '2026-11-03T03:00:00.000Z' });
  repo.create({ company: 'C', status: 'interview', applied_at: '2026-11-10T03:00:00.000Z' });
  repo.create({ company: 'D', status: 'offer', applied_at: '2026-11-11T03:00:00.000Z' });
  const s = repo.stats();
  assert.equal(s.total, 4);
  assert.equal(s.responseRate, 0.75);
  assert.equal(s.interviewRate, 0.5);
  assert.deepEqual(s.weekly, [
    { week: '2026-11-02', count: 2 },
    { week: '2026-11-09', count: 2 },
  ]);
});
