const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('../src/db');
const { createRepository } = require('../src/repository');
const { syncMailbox, SENDER_DOMAINS } = require('../src/mail');

/** Minimal stand-in for imapflow's ImapFlow that serves the fixture files. */
function fakeImap(files) {
  const calls = { searches: [], fetched: null, loggedOut: false, released: false };
  class FakeImapFlow {
    constructor(options) {
      calls.options = options;
    }
    async connect() {}
    async getMailboxLock() {
      return { release: () => (calls.released = true) };
    }
    async search(query) {
      calls.searches.push(query);
      return files.map((f, i) => ({ f, uid: i + 1 })).filter(({ f }) => f.startsWith(query.from.split('.')[0])).map(({ uid }) => uid);
    }
    async *fetch(range) {
      calls.fetched = range;
      for (const uid of range.split(',').map(Number)) {
        yield { uid, source: fs.readFileSync(path.join(__dirname, 'fixtures', files[uid - 1])) };
      }
    }
    async logout() {
      calls.loggedOut = true;
    }
  }
  return { FakeImapFlow, calls };
}

test('syncMailbox searches each job board, ingests matches and records the sync time', async () => {
  const repo = createRepository(openDb(':memory:'));
  const files = ['jobstreet-applied.eml', 'jobstreet-viewed.eml', 'linkedin-job-alert.eml', 'kalibrr-interview.eml'];
  const { FakeImapFlow, calls } = fakeImap(files);

  const summary = await syncMailbox({
    repo,
    imap: { host: 'imap.example.com', user: 'kandidat@example.com', pass: 'app-password' },
    ImapFlow: FakeImapFlow,
    logger: {},
  });

  assert.deepEqual(summary, { scanned: 4, created: 2, updated: 1, recorded: 0, duplicate: 0, ignored: 1 });
  assert.equal(calls.searches.length, SENDER_DOMAINS.length);
  assert.ok(calls.searches.every((q) => q.since instanceof Date));
  assert.equal(calls.options.secure, true);
  assert.ok(calls.released && calls.loggedOut);
  assert.ok(repo.getSetting('last_sync'));

  const second = await syncMailbox({
    repo,
    imap: { host: 'imap.example.com', user: 'kandidat@example.com', pass: 'app-password' },
    ImapFlow: FakeImapFlow,
    logger: {},
  });
  assert.equal(second.duplicate, 3, 'already-seen emails are skipped on the next sync');
});
