const path = require('node:path');
const express = require('express');
const { z } = require('zod');
const { STATUSES } = require('./classifier');

const SOURCES = ['jobstreet', 'linkedin', 'kalibrr', 'glints', 'referral', 'company-site', 'other'];

const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const applicationSchema = z.object({
  company: z.string().trim().min(1, 'company is required').max(120),
  position: optionalText(120),
  source: z.enum(SOURCES).default('other'),
  status: z.enum(STATUSES).default('applied'),
  location: optionalText(120),
  salary: optionalText(60),
  url: z
    .union([z.literal(''), z.url({ protocol: /^https?$/ })])
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
  notes: optionalText(5000),
  applied_at: z.iso
    .datetime({ offset: true })
    .or(z.iso.date())
    .transform((v) => new Date(v).toISOString())
    .optional(),
});

function createApp({ repo, sync } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'no-referrer');
    next();
  });

  const api = express.Router();

  api.get('/health', (req, res) => res.json({ ok: true }));

  api.get('/applications', (req, res) => {
    const { status, source, q } = req.query;
    res.json(repo.list({ status, source, q }));
  });

  api.get('/applications/:id', (req, res) => {
    const found = repo.get(Number(req.params.id));
    return found ? res.json(found) : res.status(404).json({ error: 'Application not found' });
  });

  api.post('/applications', (req, res) => {
    const parsed = applicationSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(validationError(parsed.error));
    res.status(201).json(repo.create(parsed.data));
  });

  api.patch('/applications/:id', (req, res) => {
    const parsed = applicationSchema.partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json(validationError(parsed.error));
    const patch = Object.fromEntries(Object.entries(parsed.data).filter(([key]) => key in req.body));
    const updated = repo.update(Number(req.params.id), patch);
    return updated ? res.json(updated) : res.status(404).json({ error: 'Application not found' });
  });

  api.delete('/applications/:id', (req, res) => {
    return repo.remove(Number(req.params.id)) ? res.status(204).end() : res.status(404).json({ error: 'Application not found' });
  });

  api.get('/stats', (req, res) => res.json(repo.stats()));

  api.get('/sync', (req, res) => res.json({ enabled: Boolean(sync), lastSync: repo.getSetting('last_sync') }));

  let running = null;
  api.post('/sync', async (req, res, next) => {
    if (!sync) return res.status(503).json({ error: 'IMAP sync is not configured. Set IMAP_USER and IMAP_PASS in .env.' });
    try {
      running ??= sync().finally(() => {
        running = null;
      });
      res.json(await running);
    } catch (error) {
      next(error);
    }
  });

  app.use('/api', api);
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
    console.error(error);
    res.status(500).json({ error: error.authenticationFailed ? 'IMAP login failed. Check IMAP_USER / IMAP_PASS.' : 'Internal server error' });
  });

  return app;
}

function validationError(error) {
  return {
    error: 'Validation failed',
    details: error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
  };
}

module.exports = { createApp, SOURCES };
