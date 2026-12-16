/**
 * Turns a job-board notification email into { source, status, company, position }.
 *
 * Job boards change their templates often, so the classifier is rule-based and
 * deliberately forgiving: it identifies the sender, picks the status from
 * keyword groups (Indonesian and English), then extracts the company and
 * position with a list of patterns, falling back to "Unknown" instead of
 * failing.
 */

const STATUSES = ['applied', 'viewed', 'interview', 'offer', 'rejected'];

const SOURCES = [
  { id: 'jobstreet', match: /jobstreet|seek\.com/i },
  { id: 'linkedin', match: /linkedin/i },
  { id: 'kalibrr', match: /kalibrr/i },
  { id: 'glints', match: /glints/i },
];

// Checked in this order: the most decisive signal wins (an offer email may
// also contain the word "interview", a rejection may say "thank you for applying").
const STATUS_RULES = [
  {
    status: 'offer',
    patterns: [/offer(ing)? letter/i, /surat penawaran/i, /penawaran kerja/i, /job offer/i, /pleased to offer/i],
  },
  {
    status: 'rejected',
    patterns: [
      /unfortunately/i,
      /not (be )?moving forward/i,
      /decided to (move|proceed) forward with other/i,
      /regret to inform/i,
      /(tidak|belum) dapat melanjutkan/i,
      /tidak (akan )?melanjutkan/i,
      /belum (bisa|dapat) menerima/i,
      /mohon maaf.{0,60}(tidak|belum) (lolos|terpilih|sesuai)/is,
      /application (was|has been) (declined|rejected)/i,
      /lamaran(mu| anda)? (ditolak|tidak lolos)/i,
    ],
  },
  {
    status: 'interview',
    patterns: [
      /interview/i,
      /wawancara/i,
      /undangan (tes|test|seleksi|psikotes)/i,
      /\bpsikotes\b/i,
      /user (interview|meeting)/i,
      /schedule (a|your) (call|meeting)/i,
      /technical test/i,
    ],
  },
  {
    status: 'viewed',
    patterns: [
      /(was|has been) viewed/i,
      /viewed your application/i,
      /(melihat|meninjau|telah dilihat|dilihat oleh)/i,
      /application (is )?(being )?reviewed/i,
      /sedang ditinjau/i,
    ],
  },
  {
    status: 'applied',
    patterns: [
      /application (was )?(sent|submitted)/i,
      /(successfully )?applied/i,
      /lamaran(mu| anda)? (telah |sudah |berhasil )?(dikirim|terkirim)/i,
      /thank(s| you) for (applying|your application)/i,
      /terima kasih (telah|sudah) melamar/i,
      /we (have )?received your application/i,
    ],
  },
];

// Company/position extraction, tried in order. Named groups: company, position.
const EXTRACTORS = [
  /lamaran(?:mu| anda)? (?:telah |sudah |berhasil )?(?:dikirim|terkirim) (?:ke|kepada) (?<company>.+?)(?: untuk (?:posisi )?(?<position>.+?))?$/im,
  /your application (?:was )?(?:sent|submitted) to (?<company>.+?)(?: for (?:the )?(?<position>.+?))?$/im,
  /your application (?:to|for) (?<position>.+?) at (?<company>.+?)(?: (?:was|has been) .+)?$/im,
  /(?<company>.+?) (?:has )?viewed your application(?: for (?<position>.+?))?$/im,
  /(?<company>.+?) (?:telah )?melihat lamaran(?:mu| anda)?(?: untuk (?:posisi )?(?<position>.+?))?$/im,
  /(?:interview|wawancara)(?: invitation| undangan)?(?: for| untuk)(?: posisi)? (?<position>.+?) (?:at|di) (?<company>.+?)$/im,
  /applied (?:for|to) (?:the )?(?<position>.+?) (?:at|di) (?<company>.+?)$/im,
  /(?:update|kabar) (?:from|dari) (?<company>.+?)$/im,
  /(?:^|: )(?<position>[^:\n]+?) (?:at|di|-|–|\|) (?<company>[^|\-–:\n]+?)$/im,
];

// Used when the company was found but the position was not (e.g. it is only in the body).
const POSITION_HINTS = [
  /(?:untuk |melamar )posisi (?<position>[^.,\n]+?)(?: di | at |[.,\n]|$)/i,
  /\bposition of (?<position>[^.,\n]+?)(?: at |[.,\n]|$)/i,
  /\bthe (?<position>[A-Z][\w /&+-]{2,60}?) (?:role|position)\b/,
  /\bfor (?<position>[A-Z][\w /&+-]{2,60}?) at /,
];

function clean(value) {
  if (!value) return undefined;
  const text = value
    .replace(/\s+/g, ' ')
    .replace(/^[\s"'“”:–-]+|[\s"'“”.!:–-]+$/g, '')
    .trim();
  return text.length >= 2 && text.length <= 120 ? text : undefined;
}

function detectSource(from = '') {
  return SOURCES.find((s) => s.match.test(from))?.id ?? 'other';
}

function detectStatus(text) {
  for (const rule of STATUS_RULES) {
    if (rule.patterns.some((p) => p.test(text))) return rule.status;
  }
  return null;
}

function findPosition(text) {
  for (const re of POSITION_HINTS) {
    const position = clean(text.match(re)?.groups?.position);
    if (position) return position;
  }
  return undefined;
}

function extractParties(subject, body) {
  const head = body.slice(0, 2000);
  for (const source of [subject, head]) {
    for (const re of EXTRACTORS) {
      const m = source.match(re);
      if (m?.groups?.company) {
        const company = clean(m.groups.company);
        if (company) {
          return { company, position: clean(m.groups.position) ?? findPosition(`${subject}\n${head}`) };
        }
      }
    }
  }
  return { company: undefined, position: undefined };
}

/**
 * @param {{ from?: string, subject?: string, text?: string, date?: Date|string, messageId?: string }} email
 * @returns {null | { source: string, status: string, company: string, position?: string, occurredAt: string, messageId?: string, subject: string }}
 */
function classify(email) {
  const subject = (email.subject ?? '').trim();
  const body = (email.text ?? '').replace(/\r/g, '');
  const source = detectSource(email.from);

  // Ignore newsletters and job alerts: they mention jobs but are not about an application.
  if (/(job alert|lowongan (baru|terbaru|untukmu)|jobs? (you may|for you)|recommended jobs|rekomendasi lowongan)/i.test(subject)) {
    return null;
  }

  const status = detectStatus(`${subject}\n${body.slice(0, 3000)}`);
  if (!status) return null;

  const { company, position } = extractParties(subject, body);
  const date = email.date ? new Date(email.date) : new Date();

  return {
    source,
    status,
    company: company ?? 'Unknown company',
    position,
    occurredAt: Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString(),
    messageId: email.messageId,
    subject,
  };
}

/** Pipeline order; a later status replaces an earlier one, except after a final decision. */
function shouldAdvance(current, next) {
  if (!current) return true;
  if (current === 'rejected' || current === 'offer') return false;
  return STATUSES.indexOf(next) > STATUSES.indexOf(current) || next === 'rejected';
}

module.exports = { classify, shouldAdvance, detectSource, detectStatus, STATUSES };
