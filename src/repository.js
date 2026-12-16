const { transaction } = require('./db');
const { shouldAdvance, STATUSES } = require('./classifier');

const COLUMNS = ['company', 'position', 'source', 'status', 'location', 'salary', 'url', 'notes', 'applied_at'];

function normalizeCompany(name) {
  return name
    .toLowerCase()
    .replace(/\b(pt|tbk|cv|inc|ltd|persero)\b\.?/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function createRepository(db) {
  const stmt = {
    list: db.prepare(`SELECT * FROM applications ORDER BY updated_at DESC, id DESC`),
    get: db.prepare(`SELECT * FROM applications WHERE id = ?`),
    events: db.prepare(`SELECT id, status, occurred_at, origin, subject FROM events WHERE application_id = ? ORDER BY occurred_at, id`),
    del: db.prepare(`DELETE FROM applications WHERE id = ?`),
    addEvent: db.prepare(
      `INSERT INTO events (application_id, status, occurred_at, origin, subject, message_id) VALUES (?, ?, ?, ?, ?, ?)`,
    ),
    hasMessage: db.prepare(`SELECT 1 FROM events WHERE message_id = ?`),
    active: db.prepare(`SELECT * FROM applications ORDER BY updated_at DESC`),
    getSetting: db.prepare(`SELECT value FROM settings WHERE key = ?`),
    setSetting: db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`),
  };

  function get(id) {
    const app = stmt.get.get(id);
    return app ? { ...app, events: stmt.events.all(id) } : null;
  }

  function list({ status, source, q } = {}) {
    const needle = q?.toLowerCase();
    return stmt.list.all().filter(
      (a) =>
        (!status || a.status === status) &&
        (!source || a.source === source) &&
        (!needle || `${a.company} ${a.position ?? ''} ${a.location ?? ''}`.toLowerCase().includes(needle)),
    );
  }

  function create(input, { origin = 'manual', subject = null, messageId = null } = {}) {
    const now = new Date().toISOString();
    const row = { source: 'other', status: 'applied', applied_at: now, ...input };
    return transaction(db, () => {
      const result = db
        .prepare(`INSERT INTO applications (${COLUMNS.join(', ')}, updated_at) VALUES (${COLUMNS.map(() => '?').join(', ')}, ?)`)
        .run(...COLUMNS.map((c) => row[c] ?? null), row.applied_at > now ? row.applied_at : now);
      const id = Number(result.lastInsertRowid);
      stmt.addEvent.run(id, row.status, row.applied_at, origin, subject, messageId);
      return get(id);
    });
  }

  function update(id, patch) {
    const current = stmt.get.get(id);
    if (!current) return null;
    const fields = COLUMNS.filter((c) => c in patch);
    if (fields.length === 0) return get(id);
    const now = new Date().toISOString();
    return transaction(db, () => {
      db.prepare(`UPDATE applications SET ${fields.map((f) => `${f} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(
        ...fields.map((f) => patch[f] ?? null),
        now,
        id,
      );
      if (patch.status && patch.status !== current.status) {
        stmt.addEvent.run(id, patch.status, now, 'manual', null, null);
      }
      return get(id);
    });
  }

  function remove(id) {
    return stmt.del.run(id).changes > 0;
  }

  /** Finds the application an email belongs to: same company (fuzzy), and same position if both are known. */
  function match({ company, position }) {
    const key = normalizeCompany(company);
    if (!key) return null;
    const candidates = stmt.active.all().filter((a) => {
      const other = normalizeCompany(a.company);
      return other === key || (key.length >= 4 && (other.includes(key) || key.includes(other)) && other.length >= 4);
    });
    if (position) {
      const exact = candidates.find((a) => a.position && a.position.toLowerCase() === position.toLowerCase());
      if (exact) return exact;
      const unknown = candidates.find((a) => !a.position);
      if (unknown) return unknown;
      if (candidates.some((a) => a.position)) return null; // same company, different role
    }
    return candidates[0] ?? null;
  }

  /**
   * Applies one classified email. Idempotent by Message-ID.
   * @returns {'created'|'updated'|'recorded'|'duplicate'}
   */
  function ingest(email) {
    if (email.messageId && stmt.hasMessage.get(email.messageId)) return 'duplicate';
    const existing = match(email);
    if (!existing) {
      create(
        { company: email.company, position: email.position, source: email.source, status: email.status, applied_at: email.occurredAt },
        { origin: 'email', subject: email.subject, messageId: email.messageId },
      );
      return 'created';
    }
    return transaction(db, () => {
      stmt.addEvent.run(existing.id, email.status, email.occurredAt, 'email', email.subject, email.messageId ?? null);
      if (shouldAdvance(existing.status, email.status)) {
        db.prepare(`UPDATE applications SET status = ?, position = COALESCE(position, ?), updated_at = ? WHERE id = ?`).run(
          email.status,
          email.position ?? null,
          new Date().toISOString(),
          existing.id,
        );
        return 'updated';
      }
      return 'recorded';
    });
  }

  function stats() {
    const apps = stmt.list.all();
    const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    const bySource = {};
    const weekly = {};
    for (const a of apps) {
      byStatus[a.status] += 1;
      bySource[a.source] = (bySource[a.source] ?? 0) + 1;
      const week = isoWeekStart(a.applied_at);
      weekly[week] = (weekly[week] ?? 0) + 1;
    }
    const total = apps.length;
    const responded = total - byStatus.applied;
    const reachedInterview = byStatus.interview + byStatus.offer;
    return {
      total,
      byStatus,
      bySource,
      weekly: Object.entries(weekly)
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(-12)
        .map(([week, count]) => ({ week, count })),
      responseRate: total ? responded / total : 0,
      interviewRate: total ? reachedInterview / total : 0,
    };
  }

  return {
    list,
    get,
    create,
    update,
    remove,
    match,
    ingest,
    stats,
    getSetting: (key) => stmt.getSetting.get(key)?.value ?? null,
    setSetting: (key, value) => stmt.setSetting.run(key, String(value)),
  };
}

function isoWeekStart(iso) {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

module.exports = { createRepository, normalizeCompany };
