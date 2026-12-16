const { simpleParser } = require('mailparser');
const { classify } = require('./classifier');

/** Senders we look at. Everything else in the mailbox is ignored without being downloaded. */
const SENDER_DOMAINS = ['jobstreet.com', 'jobstreet.co.id', 'seek.com', 'linkedin.com', 'kalibrr.com', 'glints.com'];

function htmlToText(html) {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|h\d|li)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s+/g, '\n');
}

/** Parses a raw RFC 822 message (Buffer or string) and classifies it. */
async function parseAndClassify(raw) {
  const mail = await simpleParser(raw);
  return classify({
    from: mail.from?.text ?? '',
    subject: mail.subject ?? '',
    text: mail.text || (mail.html ? htmlToText(mail.html) : ''),
    date: mail.date,
    messageId: mail.messageId,
  });
}

/**
 * Fetches job-board emails over IMAP and ingests them.
 *
 * @param {object} options
 * @param {ReturnType<import('./repository').createRepository>} options.repo
 * @param {{ host: string, port?: number, user: string, pass: string, mailbox?: string }} options.imap
 * @param {number} [options.sinceDays] how far back to look on the first sync
 * @param {Function} [options.ImapFlow] injectable for tests
 */
async function syncMailbox({ repo, imap, sinceDays = 60, ImapFlow = require('imapflow').ImapFlow, logger = console }) {
  const client = new ImapFlow({
    host: imap.host,
    port: imap.port ?? 993,
    secure: true,
    auth: { user: imap.user, pass: imap.pass },
    logger: false,
  });

  const summary = { scanned: 0, created: 0, updated: 0, recorded: 0, duplicate: 0, ignored: 0 };
  const lastSync = repo.getSetting('last_sync');
  const since = lastSync ? new Date(new Date(lastSync).getTime() - 24 * 3600 * 1000) : new Date(Date.now() - sinceDays * 24 * 3600 * 1000);

  await client.connect();
  const lock = await client.getMailboxLock(imap.mailbox ?? 'INBOX', { readOnly: true });
  try {
    const uids = new Set();
    for (const domain of SENDER_DOMAINS) {
      const found = await client.search({ since, from: domain }, { uid: true });
      for (const uid of found || []) uids.add(uid);
    }
    if (uids.size > 0) {
      for await (const message of client.fetch([...uids].join(','), { source: true }, { uid: true })) {
        summary.scanned += 1;
        const result = await parseAndClassify(message.source);
        if (!result) {
          summary.ignored += 1;
          continue;
        }
        summary[repo.ingest(result)] += 1;
      }
    }
  } finally {
    lock.release();
    await client.logout().catch(() => {});
  }
  repo.setSetting('last_sync', new Date().toISOString());
  logger.info?.(`[sync] ${JSON.stringify(summary)}`);
  return summary;
}

module.exports = { parseAndClassify, syncMailbox, htmlToText, SENDER_DOMAINS };
