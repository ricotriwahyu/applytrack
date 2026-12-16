# applytrack

[![CI](https://github.com/ricotriwahyu/applytrack/actions/workflows/ci.yml/badge.svg)](https://github.com/ricotriwahyu/applytrack/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%E2%89%A522.13-339933?logo=node.js&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-blue)

**A self-hosted job application tracker that reads your job-board emails for you.**

Applying to 50 jobs on JobStreet, LinkedIn, Kalibrr and Glints means 50 "application sent" emails, followed by "viewed", "interview", "unfortunately…" emails scattered across your inbox. applytrack connects to your mailbox over IMAP, recognises those emails (in Indonesian and English), and keeps each application up to date on a kanban board. Your data stays in one SQLite file on your machine.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/dashboard-dark.png">
  <img alt="applytrack dashboard: statistics on top, kanban board with Applied, Viewed, Interview, Offer and Rejected columns" src="docs/dashboard-light.png">
</picture>

<sub>Screenshot uses fictional demo data (`npm run seed`).</sub>

## Features

- **Email sync**: fetches only emails from JobStreet, LinkedIn, Kalibrr and Glints (searched server-side by sender), then classifies each one as *applied*, *viewed*, *interview*, *offer* or *rejected*.
- **Bilingual rules**: understands "Lamaranmu telah dikirim", "telah melihat lamaranmu", "undangan wawancara", "tidak dapat melanjutkan", as well as the English versions.
- **Smart matching**: links an email to the right application even if the company is written as "PT Contoh Teknologi Tbk" in one email and "Contoh Teknologi" in another, keeps different roles at the same company apart, and fills in the position when a later email mentions it.
- **Safe updates**: statuses only move forward (an old "viewed" email arriving late will not undo an "interview"); every email is stored once by `Message-ID`, so syncing twice is harmless.
- **Manual CRUD**: add applications from anywhere (referrals, company sites), edit details, notes, salary and links, and drag cards between columns.
- **Stats**: total applications, response rate, interview rate, offers, and applications per week.
- **Timeline**: each application shows its history, including which email moved it.
- **No build step, no external DB**: Express 5 + Node's built-in `node:sqlite` + vanilla JS. Light and dark mode.

## Quick start

Requires Node.js 22.13 or newer.

```bash
git clone https://github.com/ricotriwahyu/applytrack.git
cd applytrack
npm install
cp .env.example .env      # optional: add IMAP settings, see below
npm start                 # http://127.0.0.1:3000
```

Want to look around first? `npm run seed` creates `data/demo.db` with fictional applications; start the server with `DB_PATH=data/demo.db npm start`.

### Connecting Gmail

1. Turn on [2-Step Verification](https://myaccount.google.com/security) for your Google account.
2. Create an [App Password](https://myaccount.google.com/apppasswords) (choose "Mail").
3. Put it in `.env`:

   ```env
   IMAP_USER=you@gmail.com
   IMAP_PASS=abcd efgh ijkl mnop
   ```

4. Restart, then click **Sync email**. The first sync looks back `SYNC_SINCE_DAYS` (default 60); after that, only new mail is checked. Set `SYNC_INTERVAL_MINUTES=30` to sync automatically.

Other providers work too: set `IMAP_HOST` / `IMAP_PORT` (implicit TLS, usually port 993).

> **Security note:** applytrack has no login screen and listens on `127.0.0.1` by default. Keep it that way, or put it behind a reverse proxy with authentication. The App Password only lives in your local `.env`, which is git-ignored. The app only reads mail; it never sends, moves or deletes messages.

## How classification works

```
IMAP search (FROM jobstreet.com / linkedin.com / kalibrr.com / glints.com, SINCE last sync)
   └─ mailparser: decode MIME (base64, quoted-printable, HTML → text)
        └─ classifier: skip job alerts → pick status → extract company & position
             └─ repository.ingest: dedupe by Message-ID → match application → advance status
```

The status rules are checked in order **offer → rejected → interview → viewed → applied**, so the most decisive signal wins: a rejection that says "thank you for applying" counts as a rejection, and an offer that mentions "your interview" counts as an offer. Rules live in [`src/classifier.js`](src/classifier.js) as plain regular expressions, so adding a new phrasing is a one-line change plus a fixture.

## API

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/applications?status=&source=&q=` | List, optionally filtered |
| `POST` | `/api/applications` | Create (validated with zod) |
| `GET` | `/api/applications/:id` | One application with its event timeline |
| `PATCH` | `/api/applications/:id` | Partial update; status changes are recorded as events |
| `DELETE` | `/api/applications/:id` | Delete (events cascade) |
| `GET` | `/api/stats` | Counts by status and source, weekly volume, response & interview rate |
| `GET` / `POST` | `/api/sync` | Sync status / run an IMAP sync now |

## Testing

```bash
npm test
```

42 tests on Node's built-in test runner:

- **Parser tests** run real `.eml` files through `mailparser` and the classifier. The fixtures in [`test/fixtures`](test/fixtures) are **synthetic**: fictional companies and `example.com` addresses written to resemble each job board's notification style, covering plain text, HTML, base64 and quoted-printable bodies, Indonesian and English, plus job alerts and newsletters that must be ignored.
- **Repository tests** cover CRUD, company-name matching, idempotent ingest and out-of-order emails, on an in-memory SQLite database.
- **API tests** use supertest for validation, 404s, malformed JSON and security headers.
- **Sync test** drives `syncMailbox` with a fake IMAP client, so no real mailbox is needed.

CI runs the suite on Node 22 and 24 and smoke-tests the running server.

## Project structure

```
src/
  server.js       entry point: config, HTTP server, optional sync interval
  app.js          Express app and REST API
  classifier.js   email → { source, status, company, position }
  mail.js         MIME parsing and IMAP sync (imapflow)
  repository.js   SQLite queries, matching, stats
  db.js           schema and transaction helper (node:sqlite)
public/           dashboard (HTML, CSS, vanilla JS, drag and drop)
scripts/seed.js   fictional demo data
test/             node:test suites and synthetic .eml fixtures
```

## Roadmap

- Outlook / Microsoft 365 via OAuth instead of app passwords
- Follow-up reminders for applications with no reply after N days
- CSV export
- Rules for more job boards (Dealls, KitaLulus, Indeed)

## License

[MIT](LICENSE) © Rico Tri Wahyu
