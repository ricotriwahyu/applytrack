const STATUSES = [
  { id: 'applied', label: 'Applied' },
  { id: 'viewed', label: 'Viewed' },
  { id: 'interview', label: 'Interview' },
  { id: 'offer', label: 'Offer' },
  { id: 'rejected', label: 'Rejected' },
];
const SOURCES = {
  jobstreet: 'JobStreet',
  linkedin: 'LinkedIn',
  kalibrr: 'Kalibrr',
  glints: 'Glints',
  referral: 'Referral',
  'company-site': 'Company site',
  other: 'Other',
};

const $ = (sel) => document.querySelector(sel);
const board = $('#board');
const editor = $('#editor');
const form = $('#editor-form');
const state = { apps: [], editing: null, query: '', source: '' };

async function api(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    headers: options.body ? { 'Content-Type': 'application/json' } : {},
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data.details?.map((d) => `${d.field}: ${d.message}`).join(', ');
    throw new Error(detail || data.error || `Request failed (${res.status})`);
  }
  return data;
}

const fmtDate = (iso) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function daysAgo(iso) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return days <= 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`;
}

function renderBoard() {
  const q = state.query.toLowerCase();
  const visible = state.apps.filter(
    (a) =>
      (!state.source || a.source === state.source) &&
      (!q || `${a.company} ${a.position ?? ''} ${a.location ?? ''}`.toLowerCase().includes(q)),
  );

  board.replaceChildren(
    ...STATUSES.map(({ id, label }) => {
      const items = visible.filter((a) => a.status === id);
      const column = document.createElement('div');
      column.className = 'column';
      column.dataset.status = id;
      column.innerHTML = `<div class="column-head"><span class="dot" style="background:var(--${id})"></span>${label}<span class="count">${items.length}</span></div><div class="column-body"></div>`;
      const body = column.querySelector('.column-body');
      if (items.length === 0) body.innerHTML = '<div class="column-empty">Nothing here yet</div>';
      for (const app of items) body.append(renderCard(app));
      wireDrop(column);
      return column;
    }),
  );
}

function renderCard(app) {
  const card = $('#card-template').content.firstElementChild.cloneNode(true);
  card.dataset.id = app.id;
  card.style.setProperty('--status-color', `var(--${app.status})`);
  card.querySelector('.card-company').textContent = app.company;
  card.querySelector('.badge').textContent = SOURCES[app.source] ?? app.source;
  card.querySelector('.card-position').textContent = app.position || '—';
  card.querySelector('.card-meta').textContent = [app.location, `applied ${daysAgo(app.applied_at)}`].filter(Boolean).join(' · ');
  card.addEventListener('click', () => openEditor(app.id));
  card.addEventListener('keydown', (e) => e.key === 'Enter' && openEditor(app.id));
  card.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('text/plain', String(app.id));
    e.dataTransfer.effectAllowed = 'move';
    card.classList.add('dragging');
  });
  card.addEventListener('dragend', () => card.classList.remove('dragging'));
  return card;
}

function wireDrop(column) {
  column.addEventListener('dragover', (e) => {
    e.preventDefault();
    column.classList.add('drag-over');
  });
  column.addEventListener('dragleave', () => column.classList.remove('drag-over'));
  column.addEventListener('drop', async (e) => {
    e.preventDefault();
    column.classList.remove('drag-over');
    const id = Number(e.dataTransfer.getData('text/plain'));
    const app = state.apps.find((a) => a.id === id);
    if (!app || app.status === column.dataset.status) return;
    app.status = column.dataset.status; // optimistic
    renderBoard();
    try {
      await api(`/applications/${id}`, { method: 'PATCH', body: { status: column.dataset.status } });
    } finally {
      await refresh();
    }
  });
}

function renderStats(stats) {
  const pct = (v) => `${Math.round(v * 100)}%`;
  $('#stat-total').textContent = stats.total;
  $('#stat-response').textContent = pct(stats.responseRate);
  $('#stat-interview').textContent = pct(stats.interviewRate);
  $('#stat-offers').textContent = stats.byStatus.offer;

  const chart = $('#weekly-chart');
  if (stats.weekly.length === 0) {
    chart.innerHTML = '<span class="empty">No data yet</span>';
    return;
  }
  const max = Math.max(...stats.weekly.map((w) => w.count));
  chart.replaceChildren(
    ...stats.weekly.map((w) => {
      const bar = document.createElement('div');
      bar.className = 'bar';
      bar.style.height = `${Math.max(6, (w.count / max) * 100)}%`;
      bar.title = `Week of ${fmtDate(w.week)}: ${w.count}`;
      return bar;
    }),
  );
}

async function refresh() {
  const [apps, stats] = await Promise.all([api('/applications'), api('/stats')]);
  state.apps = apps;
  renderBoard();
  renderStats(stats);
}

async function openEditor(id) {
  form.reset();
  $('#form-error').textContent = '';
  $('#timeline').replaceChildren();
  state.editing = id ?? null;
  $('#editor-title').textContent = id ? 'Edit application' : 'Add application';
  $('#delete-btn').hidden = !id;
  form.elements.applied_at.value = new Date().toISOString().slice(0, 10);

  if (id) {
    const app = await api(`/applications/${id}`);
    for (const key of ['company', 'position', 'status', 'source', 'location', 'salary', 'url', 'notes']) {
      form.elements[key].value = app[key] ?? '';
    }
    form.elements.applied_at.value = app.applied_at.slice(0, 10);
    $('#timeline').replaceChildren(
      ...app.events.map((ev) => {
        const li = document.createElement('li');
        const label = STATUSES.find((s) => s.id === ev.status)?.label ?? ev.status;
        li.textContent = `${fmtDate(ev.occurred_at)} · ${label}${ev.origin === 'email' ? ` · from email: “${ev.subject ?? ''}”` : ''}`;
        return li;
      }),
    );
  }
  editor.showModal();
  form.elements.company.focus();
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(form));
  try {
    if (state.editing) await api(`/applications/${state.editing}`, { method: 'PATCH', body });
    else await api('/applications', { method: 'POST', body });
    editor.close();
    await refresh();
  } catch (error) {
    $('#form-error').textContent = error.message;
  }
});

$('#delete-btn').addEventListener('click', async () => {
  if (!state.editing || !confirm('Delete this application?')) return;
  await api(`/applications/${state.editing}`, { method: 'DELETE' });
  editor.close();
  await refresh();
});

editor.addEventListener('click', (e) => {
  if (e.target === editor || e.target.closest('[data-close]')) editor.close();
});

$('#add-btn').addEventListener('click', () => openEditor());
$('#search').addEventListener('input', (e) => {
  state.query = e.target.value;
  renderBoard();
});
$('#source-filter').addEventListener('change', (e) => {
  state.source = e.target.value;
  renderBoard();
});

const syncBtn = $('#sync-btn');
const syncStatus = $('#sync-status');
syncBtn.addEventListener('click', async () => {
  syncBtn.disabled = true;
  syncStatus.textContent = 'Checking your inbox…';
  try {
    const r = await api('/sync', { method: 'POST' });
    syncStatus.textContent = `Scanned ${r.scanned} emails: ${r.created} new, ${r.updated} updated, ${r.ignored} ignored.`;
    await refresh();
  } catch (error) {
    syncStatus.textContent = error.message;
  } finally {
    syncBtn.disabled = false;
  }
});

function fillSelect(select, entries) {
  for (const [value, label] of entries) select.add(new Option(label, value));
}
fillSelect(form.elements.status, STATUSES.map((s) => [s.id, s.label]));
fillSelect(form.elements.source, Object.entries(SOURCES));
fillSelect($('#source-filter'), Object.entries(SOURCES));

api('/sync').then(({ enabled, lastSync }) => {
  if (!enabled) {
    syncBtn.title = 'Set IMAP_USER and IMAP_PASS in .env to enable';
  } else if (lastSync) {
    syncStatus.textContent = `Last synced ${daysAgo(lastSync)} (${new Date(lastSync).toLocaleString()}).`;
  }
});

refresh().catch((error) => {
  syncStatus.textContent = `Could not load data: ${error.message}`;
});
