const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS applications (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  company     TEXT NOT NULL,
  position    TEXT,
  source      TEXT NOT NULL DEFAULT 'other',
  status      TEXT NOT NULL DEFAULT 'applied'
              CHECK (status IN ('applied', 'viewed', 'interview', 'offer', 'rejected')),
  location    TEXT,
  salary      TEXT,
  url         TEXT,
  notes       TEXT,
  applied_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  status         TEXT NOT NULL,
  occurred_at    TEXT NOT NULL,
  origin         TEXT NOT NULL DEFAULT 'manual',  -- 'manual' or 'email'
  subject        TEXT,
  message_id     TEXT UNIQUE
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE INDEX IF NOT EXISTS idx_app_company ON applications(lower(company));
CREATE INDEX IF NOT EXISTS idx_events_app ON events(application_id);
`;

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  return db;
}

function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

module.exports = { openDb, transaction };
