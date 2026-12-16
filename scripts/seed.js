#!/usr/bin/env node
// Fills a database with fictional demo data, e.g. for screenshots.
// Usage: DB_PATH=data/demo.db node scripts/seed.js
require('dotenv').config({ quiet: true });
const { openDb } = require('../src/db');
const { createRepository } = require('../src/repository');

const DB_PATH = process.env.DB_PATH || 'data/demo.db';
const repo = createRepository(openDb(DB_PATH));

const day = 86_400_000;
const ago = (days) => new Date(Date.now() - days * day).toISOString();

const demo = [
  ['Contoh Teknologi Nusantara', 'Backend Developer', 'jobstreet', 'interview', 'Jakarta Selatan', 'Rp 9–12 jt', 26],
  ['Kopi Data Labs', 'Full Stack Engineer', 'linkedin', 'viewed', 'Jakarta (Hybrid)', null, 19],
  ['Awan Sejahtera', 'QA Automation Engineer', 'kalibrr', 'offer', 'Remote', 'Rp 10 jt', 40],
  ['Pelita Fintech', 'Software Engineer', 'glints', 'rejected', 'Tangerang', null, 33],
  ['Sinar Logistik Indonesia', 'Frontend Developer', 'jobstreet', 'rejected', 'Bekasi', null, 30],
  ['Rumah Kode Studio', 'Node.js Developer', 'glints', 'applied', 'Bandung', 'Rp 7–9 jt', 3],
  ['Garuda Cloud Solutions', 'DevOps Engineer', 'linkedin', 'applied', 'Jakarta Pusat', null, 5],
  ['Mitra Asuransi Digital', 'API Engineer', 'kalibrr', 'interview', 'Jakarta Barat', null, 12],
  ['Bumi Retail Tech', 'Backend Engineer (Go)', 'jobstreet', 'viewed', 'Depok', null, 9],
  ['Tanah Air Edu', 'Full Stack Developer', 'company-site', 'applied', 'Remote', null, 1],
  ['Samudra Payments', 'Software Engineer in Test', 'referral', 'viewed', 'Jakarta Selatan', null, 15],
  ['Lintas Data Analitika', 'Data Engineer', 'linkedin', 'applied', 'Surabaya', null, 7],
];

if (repo.list().length > 0) {
  console.log(`${DB_PATH} already has data; nothing to do.`);
  process.exit(0);
}

for (const [company, position, source, status, location, salary, days] of demo) {
  const app = repo.create({ company, position, source, status: 'applied', location, salary, applied_at: ago(days) });
  if (status !== 'applied') repo.update(app.id, { status });
}
console.log(`Seeded ${demo.length} demo applications into ${DB_PATH}`);
