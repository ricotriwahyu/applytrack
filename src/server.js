#!/usr/bin/env node
require('dotenv').config({ quiet: true });
const { openDb } = require('./db');
const { createRepository } = require('./repository');
const { createApp } = require('./app');
const { syncMailbox } = require('./mail');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const DB_PATH = process.env.DB_PATH || 'data/applytrack.db';

const repo = createRepository(openDb(DB_PATH));

const imap =
  process.env.IMAP_USER && process.env.IMAP_PASS
    ? {
        host: process.env.IMAP_HOST || 'imap.gmail.com',
        port: Number(process.env.IMAP_PORT) || 993,
        user: process.env.IMAP_USER,
        pass: process.env.IMAP_PASS,
        mailbox: process.env.IMAP_MAILBOX || 'INBOX',
      }
    : null;

const sync = imap ? () => syncMailbox({ repo, imap, sinceDays: Number(process.env.SYNC_SINCE_DAYS) || 60 }) : null;

createApp({ repo, sync }).listen(PORT, HOST, () => {
  console.log(`applytrack running at http://${HOST}:${PORT}`);
  console.log(imap ? `IMAP sync enabled for ${imap.host}` : 'IMAP sync disabled (set IMAP_USER and IMAP_PASS to enable)');
});

const minutes = Number(process.env.SYNC_INTERVAL_MINUTES) || 0;
if (sync && minutes > 0) {
  const run = () => sync().catch((error) => console.error('[sync] failed:', error.message));
  setInterval(run, minutes * 60 * 1000).unref();
  run();
}
