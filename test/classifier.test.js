const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseAndClassify, htmlToText } = require('../src/mail');
const { classify, shouldAdvance, detectSource } = require('../src/classifier');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name));

describe('parseAndClassify (synthetic .eml fixtures)', () => {
  const cases = [
    ['jobstreet-applied.eml', 'jobstreet', 'applied', 'PT Contoh Teknologi Nusantara', 'Backend Developer'],
    ['jobstreet-viewed.eml', 'jobstreet', 'viewed', 'PT Contoh Teknologi Nusantara', 'Backend Developer'],
    ['jobstreet-rejected-id.eml', 'jobstreet', 'rejected', 'Sinar Logistik Indonesia', 'Frontend Developer'],
    ['linkedin-applied.eml', 'linkedin', 'applied', 'Kopi Data Labs', undefined],
    ['linkedin-viewed.eml', 'linkedin', 'viewed', 'Kopi Data Labs', 'Full Stack Engineer'],
    ['kalibrr-interview.eml', 'kalibrr', 'interview', 'Awan Sejahtera', 'QA Automation Engineer'],
    ['kalibrr-offer.eml', 'kalibrr', 'offer', 'Awan Sejahtera', 'QA Automation Engineer'],
    ['glints-applied.eml', 'glints', 'applied', 'Pelita Fintech', 'DevOps Engineer'],
    ['glints-rejected.eml', 'glints', 'rejected', 'Pelita Fintech', 'Software Engineer'],
  ];

  for (const [file, source, status, company, position] of cases) {
    test(file, async () => {
      const result = await parseAndClassify(fixture(file));
      assert.ok(result, 'expected the email to be classified');
      assert.equal(result.source, source);
      assert.equal(result.status, status);
      assert.equal(result.company, company);
      assert.equal(result.position, position);
      assert.match(result.messageId, /@applytrack\.test>$/);
      assert.ok(!Number.isNaN(Date.parse(result.occurredAt)));
    });
  }

  test('ignores job alerts even when they mention "interview"', async () => {
    assert.equal(await parseAndClassify(fixture('linkedin-job-alert.eml')), null);
  });

  test('ignores unrelated email', async () => {
    assert.equal(await parseAndClassify(fixture('newsletter.eml')), null);
  });

  test('decodes quoted-printable and base64 bodies', async () => {
    const qp = await parseAndClassify(fixture('kalibrr-interview.eml'));
    const b64 = await parseAndClassify(fixture('jobstreet-rejected-id.eml'));
    assert.equal(qp.status, 'interview');
    assert.equal(b64.status, 'rejected');
  });

  test('uses the date header for the event time', async () => {
    const result = await parseAndClassify(fixture('jobstreet-applied.eml'));
    assert.equal(result.occurredAt, '2026-11-02T02:15:00.000Z');
  });
});

describe('classify', () => {
  test('an offer wins over the word "interview" in the same email', () => {
    const r = classify({ from: 'x@kalibrr.com', subject: 'Job offer from Foo Corp', text: 'After your interview we are pleased to offer you the role.' });
    assert.equal(r.status, 'offer');
  });

  test('a rejection wins over "thank you for applying"', () => {
    const r = classify({ from: 'x@glints.com', subject: 'Update from Foo Corp', text: 'Thank you for applying. Unfortunately we will not be moving forward.' });
    assert.equal(r.status, 'rejected');
  });

  test('falls back to "Unknown company" instead of failing', () => {
    const r = classify({ from: 'noreply@jobstreet.com', subject: 'Lamaranmu berhasil dikirim', text: '' });
    assert.equal(r.status, 'applied');
    assert.equal(r.company, 'Unknown company');
  });

  test('returns null when no status keyword is present', () => {
    assert.equal(classify({ from: 'noreply@linkedin.com', subject: 'You appeared in 5 searches', text: '' }), null);
  });

  test('detects the source from the sender', () => {
    assert.equal(detectSource('JobStreet <noreply@jobstreet.com>'), 'jobstreet');
    assert.equal(detectSource('Glints <noreply@glints.com>'), 'glints');
    assert.equal(detectSource('hr@company.co.id'), 'other');
  });
});

describe('shouldAdvance', () => {
  test('moves forward through the pipeline', () => {
    assert.equal(shouldAdvance('applied', 'viewed'), true);
    assert.equal(shouldAdvance('viewed', 'interview'), true);
    assert.equal(shouldAdvance('interview', 'offer'), true);
  });

  test('never moves backwards', () => {
    assert.equal(shouldAdvance('interview', 'viewed'), false);
    assert.equal(shouldAdvance('viewed', 'applied'), false);
  });

  test('a rejection can happen at any stage, and final states stay final', () => {
    assert.equal(shouldAdvance('interview', 'rejected'), true);
    assert.equal(shouldAdvance('rejected', 'viewed'), false);
    assert.equal(shouldAdvance('offer', 'rejected'), false);
  });
});

test('htmlToText strips tags and decodes common entities', () => {
  assert.equal(htmlToText('<p>A &amp; B</p><script>x()</script>').trim(), 'A & B');
});
