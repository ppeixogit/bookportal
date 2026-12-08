/* Manga & Books Portal — SPA frontend */
'use strict';

// ---------- state & helpers ----------
let S = { works: [], items: [], alerts: [], settings: { smtp: {}, alerts: {}, defaults: {} }, meta: {}, stats: {} };

const TYPE_LABELS = { manga: 'Manga', hq: 'HQ/Comic', novel: 'Novel', book: 'Book', 'light-novel': 'Light Novel', artbook: 'Artbook', other: 'Other' };
const MYSTATUS_LABELS = { incomplete: 'Incomplete', completed: 'Completed', dropped: 'Dropped', planned: 'Planned' };
const PUBSTATUS_LABELS = { ongoing: 'Ongoing', completed: 'Completed', hiatus: 'Hiatus', dropped: 'Dropped', unknown: 'Unknown' };
const LANGUAGE_LABELS = { 'pt-BR': 'PT-BR', 'pt-PT': 'PT-PT', es: 'ES', en: 'EN', ja: 'JA', fr: 'FR', de: 'DE', other: 'Other' };
const VOLUME_LABELS = { 'pt-BR': 'Volumes BR', 'pt-PT': 'Volumes PT', es: 'Volumes MX', en: 'Volumes US', ja: 'Volumes JP', fr: 'Volumes FR', de: 'Volumes DE', other: 'Volumes' };
const volLabel = (lang) => VOLUME_LABELS[lang] || 'Volumes';
const volumeTarget = (w) => {
  if (w.totalVolumes != null) return w.totalVolumes;
  return w.language === 'pt-BR' ? (w.totalVolumesBR ?? w.totalVolumesJP ?? 0) : (w.totalVolumesJP ?? 0);
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// API base (configurable in index.html for split frontend/backend hosting)
function apiUrl(p) { return (window.PORTAL_API || '') + p; }
window.dl = (p) => window.open(apiUrl(p));

// ---------- auth ----------
const TOKEN_KEY = 'mp_token';
const getToken = () => localStorage.getItem(TOKEN_KEY) || '';
function isReadOnly() { return !!(S.auth && S.auth.enabled && !S.auth.loggedIn); }

async function api(path, opts = {}) {
  const rawBody = typeof opts.body === 'string' || opts.body instanceof Blob || opts.body instanceof ArrayBuffer || opts.body instanceof Uint8Array;
  const headers = rawBody || opts.body instanceof FormData
    ? (opts.headers || {})
    : { 'content-type': 'application/json', ...(opts.headers || {}) };
  const token = getToken();
  if (token) headers['authorization'] = 'Bearer ' + token;
  const res = await fetch(apiUrl(path), {
    headers,
    ...opts,
    body: rawBody || opts.body instanceof FormData ? opts.body : (opts.body ? JSON.stringify(opts.body) : undefined),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    localStorage.removeItem(TOKEN_KEY);
    S.auth = { enabled: true, loggedIn: false };
    document.body.classList.add('readonly');
    if (String(path).includes('/api/auth/login')) throw new Error(data.error || 'Wrong password');
    if (location.hash !== '#/login') {
      toast('Login required — sign in to make changes.', 'error');
      location.hash = '#/login';
    }
    throw new Error(data.error || 'Login required');
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}
function coverImg(url, cls = '') {
  const proxy = url ? `/api/img?url=${encodeURIComponent(url)}` : '';
  return proxy ? `<img src="${esc(proxy)}" alt="" loading="lazy" class="${cls}">` : `<div class="cover-fallback"><span class="ms filled">image</span></div>`;
}
const coverPh = () => `<div class="cover-ph"><span class="ms filled">image</span></div>`;

function toast(msg, type = 'info', ms = 3500) {
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.innerHTML = esc(msg);
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), ms);
}

function confirmModal(title, message, { okLabel = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    const root = $('#modalRoot');
    root.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal">
          <h3>${esc(title)}</h3>
          <p>${esc(message)}</p>
          <div class="modal-actions">
            <button class="btn" data-act="cancel">Cancel</button>
            <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-act="ok">${esc(okLabel)}</button>
          </div>
        </div>
      </div>`;
    const close = (v) => { root.innerHTML = ''; resolve(v); };
    $('[data-act="cancel"]', root).onclick = () => close(false);
    $('[data-act="ok"]', root).onclick = () => close(true);
    $('.modal-backdrop', root).onclick = (e) => { if (e.target === $('.modal-backdrop', root)) close(false); };
  });
}

function promptModal(title, fields, okLabel = 'OK') {
  return new Promise((resolve) => {
    const root = $('#modalRoot');
    const inputs = fields.map((f) => `
      <label class="field">
        ${esc(f.label)}
        <input type="${f.type || 'text'}" data-key="${esc(f.key)}" value="${esc(f.value ?? '')}" ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''}>
      </label>`).join('');
    root.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal">
          <h3>${esc(title)}</h3>
          <div class="flex" style="flex-direction:column;align-items:stretch">${inputs}</div>
          <div class="modal-actions">
            <button class="btn" data-act="cancel">Cancel</button>
            <button class="btn btn-primary" data-act="ok">${esc(okLabel)}</button>
          </div>
        </div>
      </div>`;
    const close = (v) => { root.innerHTML = ''; resolve(v); };
    $('[data-act="cancel"]', root).onclick = () => close(null);
    $('[data-act="ok"]', root).onclick = () => {
      const out = {};
      $$('input[data-key]', root).forEach((i) => { out[i.dataset.key] = i.value.trim(); });
      close(out);
    };
    $('.modal-backdrop', root).onclick = (e) => { if (e.target === $('.modal-backdrop', root)) close(null); };
  });
}

// ---------- filters ----------
const FILTER_DEFAULTS = { q: '', type: '', publisher: '', myStatus: '', pubStatus: '', language: '', storage: '', tag: '', missingOnly: false };
function loadFilters() {
  try { return { ...FILTER_DEFAULTS, ...JSON.parse(localStorage.getItem('filters') || '{}') }; }
  catch { return { ...FILTER_DEFAULTS }; }
}
function saveFilters() { localStorage.setItem('filters', JSON.stringify(filters)); }
const filters = loadFilters();

// table view state
let tableExpanded = new Set();
let tableSelected = new Set();
let tableFilter = { q: '', type: '' };

function itemsOf(workId) { return S.items.filter((i) => i.workId === workId); }

function matchesFilter(w) {
  const its = itemsOf(w.id);
  if (filters.type && w.type !== filters.type) return false;
  if (filters.publisher && w.publisher !== filters.publisher) return false;
  if (filters.myStatus && w.myStatus !== filters.myStatus) return false;
  if (filters.pubStatus && w.pubStatus !== filters.pubStatus) return false;
  if (filters.language && w.language !== filters.language) return false;
  if (filters.tag && !(w.tags || []).includes(filters.tag)) return false;
  if (filters.storage && !its.some((i) => i.storage === filters.storage)) return false;
  if (filters.missingOnly && !its.some((i) => !i.owned)) return false;
  if (filters.q) {
    const hay = norm([w.title, w.originalTitle, w.author, w.publisher, (w.tags || []).join(' '), ...(w.altTitles || [])].join(' '));
    if (!hay.includes(norm(filters.q))) return false;
  }
  return true;
}

function filterOptions() {
  const pubs = new Set(), tags = new Set(), storages = new Set();
  S.works.forEach((w) => { if (w.publisher) pubs.add(w.publisher); (w.tags || []).forEach((t) => tags.add(t)); });
  S.items.forEach((i) => { if (i.storage) storages.add(i.storage); });
  return { pubs: [...pubs].sort(), tags: [...tags].sort(), storages: [...storages].sort() };
}

// ---------- init / router ----------
async function init() {
  await refresh();
  window.addEventListener('hashchange', route);
  route();
}

async function refresh() {
  S = await api('/api/state');
  updateAlertBadge();
}

function updateAlertBadge() {
  const b = $('#alertCount');
  const n = S.alerts.filter((a) => !a.read).length;
  b.textContent = n;
  b.classList.toggle('hidden', n === 0);
}

function route() {
  const hash = location.hash || '#/';
  const app = $('#app');
  let m;
  if (hash.startsWith('#/login')) renderLogin();
  else if ((m = hash.match(/^#\/work\/(.+)$/))) renderWork(m[1]);
  else if (hash.startsWith('#/table')) renderTable();
  else if (hash.startsWith('#/overview')) renderOverview();
  else if (hash.startsWith('#/import')) renderImport();
  else if (hash.startsWith('#/alerts')) renderAlerts();
  else if (hash.startsWith('#/settings')) renderSettings();
  else if (hash.startsWith('#/add')) renderAdd();
  else renderLibrary();
  const active = hash === '#/' ? 'library'
    : hash.startsWith('#/table') ? 'table'
    : hash.startsWith('#/overview') ? 'overview'
    : hash.startsWith('#/import') ? 'import'
    : hash.startsWith('#/alerts') ? 'alerts'
    : hash.startsWith('#/settings') ? 'settings' : '';
  $$('.topbar nav a[data-nav]').forEach((a) => {
    a.classList.toggle('active', a.dataset.nav === active);
  });
  // read-only visitors: browsing works, editing controls are disabled/hidden
  document.body.classList.toggle('readonly', isReadOnly());
  if (isReadOnly()) {
    $$('#app input, #app select, #app textarea, #app button').forEach((el) => {
      if (!el.closest('#loginBox')) el.disabled = true;
    });
  }
  window.scrollTo(0, 0);
}

// ---------- login ----------
function renderLogin() {
  const app = $('#app');
  app.innerHTML = `
    <div class="login-wrap">
      <div class="login-card" id="loginBox">
        <div class="brand-icon" style="margin:0 auto 6px"><span class="ms">auto_stories</span></div>
        <h1>Manga &amp; Books</h1>
        <p class="muted small" style="text-align:center;margin:0">
          ${isReadOnly() || S.auth?.enabled ? 'Browsing is open to everyone — sign in to edit collections, add works and manage the library.' : 'Login is not enabled yet. Set a password in Settings to protect editing.'}
        </p>
        <div id="loginMsg" class="muted small" style="min-height:18px;text-align:center;color:var(--red)"></div>
        <input type="password" id="loginPass" placeholder="Password" autocomplete="current-password">
        <button class="btn btn-primary" id="loginBtn" style="width:100%;justify-content:center"><span class="ms">login</span> Sign in</button>
        <a class="back-link" href="#/" style="text-align:center;display:block;margin-top:8px"><span class="ms">arrow_back</span> Browse without signing in</a>
      </div>
    </div>`;
  if (!S.auth?.enabled) {
    $('#loginMsg').textContent = 'Login is not enabled — you can browse freely.';
    $('#loginBtn').disabled = true;
  }
  const doLogin = async () => {
    const pw = $('#loginPass').value;
    if (!pw) return;
    $('#loginBtn').disabled = true;
    try {
      const r = await api('/api/auth/login', { method: 'POST', body: { password: pw } });
      localStorage.setItem(TOKEN_KEY, r.token);
      await refresh();
      toast('Signed in', 'success');
      location.hash = '#/';
    } catch (e) {
      $('#loginMsg').textContent = e.message;
      $('#loginBtn').disabled = false;
    }
  };
  $('#loginBtn').onclick = doLogin;
  $('#loginPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
}

// ---------- library (grid) ----------
function renderLibrary() {
  const app = $('#app');
  const opts = filterOptions();
  const sel = (key, list, label, labels = null) => `
    <select data-filter="${key}" title="${label}">
      <option value="">${label}</option>
      ${list.map((v) => `<option value="${esc(v)}" ${filters[key] === v ? 'selected' : ''}>${esc(labels ? (labels[v] || v) : v)}</option>`).join('')}
    </select>`;

  app.innerHTML = `
    <div class="page-title">
      <h1>Library <span class="muted small">(${S.works.filter(matchesFilter).length}/${S.works.length} works)</span></h1>
      <div class="flex">
        <button class="btn" id="exportXlsx"><span class="ms">table_view</span> Excel (filtered)</button>
        <button class="btn" id="exportXlsxAll"><span class="ms">grid_view</span> Excel (all)</button>
        <button class="btn" id="exportCsv"><span class="ms">download</span> CSV (filtered)</button>
      </div>
    </div>
    <div class="toolbar">
      <input type="search" id="fq" placeholder="Search title, author, publisher, tags…" value="${esc(filters.q)}">
      ${sel('type', Object.keys(TYPE_LABELS), 'Type', TYPE_LABELS)}
      ${sel('publisher', opts.pubs, 'Publisher')}
      ${sel('myStatus', Object.keys(MYSTATUS_LABELS), 'My status', MYSTATUS_LABELS)}
      ${sel('pubStatus', Object.keys(PUBSTATUS_LABELS), 'Publisher status', PUBSTATUS_LABELS)}
      ${sel('language', Object.keys(LANGUAGE_LABELS), 'Language', LANGUAGE_LABELS)}
      ${sel('storage', opts.storages, 'Storage')}
      ${sel('tag', opts.tags, 'Tag')}
      <label class="small" style="display:flex;gap:5px;align-items:center;white-space:nowrap">
        <input type="checkbox" id="fMissing" ${filters.missingOnly ? 'checked' : ''}> Missing only
      </label>
      <span class="spacer"></span>
      <span class="filter-count">${S.stats.works} works · ${S.stats.items} entries · ${S.stats.missing} missing</span>
    </div>
    <div id="gridWrap"></div>`;

  renderGrid();

  $('#fq').addEventListener('input', (e) => { filters.q = e.target.value; saveFilters(); renderGrid(); });
  $$('[data-filter]').forEach((elSel) => elSel.addEventListener('change', (e) => {
    filters[e.target.dataset.filter] = e.target.value; saveFilters(); renderGrid();
  }));
  $('#fMissing').addEventListener('change', (e) => { filters.missingOnly = e.target.checked; saveFilters(); renderGrid(); });
  $('#exportXlsx').onclick = () => window.open(apiUrl(`/api/export.xlsx?f=${encodeURIComponent(JSON.stringify(filters))}`), '_blank');
  $('#exportXlsxAll').onclick = () => window.open(apiUrl('/api/export.xlsx?f=' + encodeURIComponent('{}')), '_blank');
  $('#exportCsv').onclick = () => window.open(apiUrl(`/api/export.csv?f=${encodeURIComponent(JSON.stringify(filters))}`), '_blank');
}

function renderGrid() {
  const wrap = $('#gridWrap');
  const works = S.works.filter(matchesFilter);
  if (!works.length) {
    wrap.innerHTML = `<div class="empty"><span class="big ms filled">grid_view</span>No works here yet.<br><br>
      <a class="btn btn-primary" href="#/add"><span class="ms">add</span> Add your first work</a></div>`;
    return;
  }
  wrap.innerHTML = `<div class="grid">${works.map(workCard).join('')}</div>`;
  $$('.card', wrap).forEach((c) => {
    c.onclick = () => { location.hash = '#/work/' + c.dataset.id; };
  });
}

function isStandaloneBook(w, its = null) {
  const list = its || itemsOf(w.id);
  return !w.isCollection && list.length <= 1 && ['book', 'novel', 'light-novel'].includes(w.type);
}

function workCard(w) {
  const its = itemsOf(w.id);
  const owned = its.filter((i) => i.owned);
  const standalone = isStandaloneBook(w, its);
  const single = !w.isCollection && its.length === 1 && volumeTarget(w) <= 1;
  const target = standalone ? 0 : volumeTarget(w);
  const totalShown = Math.max(its.length, target);
  const missing = totalShown - owned.length;
  const qty = owned.reduce((s, i) => s + (i.quantity || 0), 0);
  const progress = totalShown ? Math.round((owned.length / totalShown) * 100) : 0;
  const orig = w.originalTitle && norm(w.originalTitle) !== norm(w.title) ? w.originalTitle : '';
  return `
  <div class="card" data-id="${esc(w.id)}">
    <div class="cover">${coverImg(w.coverUrl)}</div>
    <div class="info">
      <div class="title">${esc(w.title)}</div>
      ${orig ? `<div class="author" title="Original title">${esc(orig)}</div>` : ''}
      <div class="author">${esc(w.author || w.publisher || '')}</div>
      <div class="badges">
        <span class="badge-sm">${esc(TYPE_LABELS[w.type] || w.type)}</span>
        <span class="badge-sm">${esc(LANGUAGE_LABELS[w.language] || w.language)}</span>
        <span class="badge-sm st-${esc(w.myStatus)}">${esc(MYSTATUS_LABELS[w.myStatus] || w.myStatus)}</span>
        ${missing > 0 ? `<span class="badge-sm missing">${missing} missing</span>` : ''}
      </div>
      <div class="progress">
        ${standalone
          ? `<div class="progress-text"><span class="ms" style="font-size:13px;color:var(--violet)">menu_book</span> Book${owned.length ? ' · owned' : ' · missing'}</div>`
          : single
          ? `<div class="progress-text"><span class="ms" style="font-size:13px;color:var(--violet)">looks_one</span> Single volume${owned.length ? ' · owned' : ' · missing'}</div>`
          : `<div class="progress-text">${totalShown ? `${owned.length}/${totalShown} owned${qty > owned.length ? ` (${qty} copies)` : ''}` : (w.pubStatus === 'ongoing' ? 'ongoing' : 'no volumes listed')}</div>
             ${totalShown ? `<div class="progress-bar"><div style="width:${progress}%"></div></div>` : ''}`}
      </div>
    </div>
  </div>`;
}

// ---------- work detail ----------
function renderWork(id) {
  const app = $('#app');
  const w = S.works.find((x) => x.id === id);
  if (!w) { app.innerHTML = `<div class="empty">Work not found. <a href="#/">Back to library</a></div>`; return; }
  const its = itemsOf(id).slice().sort((a, b) => (a.number ?? 1e9) - (b.number ?? 1e9) || (a.title || '').localeCompare(b.title || ''));
  // auto-generate the missing volume cards up to the known edition count
  const target = volumeTarget(w);
  const realNums = new Set(its.map((i) => i.number));
  const virtuals = [];
  for (let n = 1; n <= target && n <= 400; n++) if (!realNums.has(n)) virtuals.push(n);
  // single-volume works (like "1 Litro de Lágrimas") show the volume's ISBN /
  // owned / storage directly on the work card instead of a "Vol. 1" card
  const inlineIt = !w.isCollection && its.length === 1 && (['book', 'novel', 'light-novel'].includes(w.type) || target <= 1) ? its[0] : null;

  app.innerHTML = `
    <a class="back-link" href="#/"><span class="ms">arrow_back</span> Back to library</a>
    <div class="work-head">
      <div>
        <div class="cover">${coverImg(w.coverUrl)}</div>
        <input type="url" id="fCover" placeholder="Cover image URL" value="${esc(w.coverUrl)}">
      </div>
      <div class="work-form">
        <label class="field span2">Title *<input id="fTitle" value="${esc(w.title)}"></label>
        <label class="field">Original title<input id="fOriginalTitle" value="${esc(w.originalTitle || '')}"></label>
        <label class="field">Author<input id="fAuthor" value="${esc(w.author || '')}"></label>
        <label class="field">Publisher<input id="fPublisher" value="${esc(w.publisher || '')}"></label>
        <label class="field">Publisher (original)<input id="fPublisherOriginal" value="${esc(w.publisherOriginal || '')}"></label>
        <label class="field">Type
          <select id="fType">${Object.entries(TYPE_LABELS).map(([k, v]) => `<option value="${k}" ${w.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        </label>
        <label class="field">Language
          <select id="fLanguage">${Object.entries(LANGUAGE_LABELS).map(([k, v]) => `<option value="${k}" ${w.language === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        </label>
        <label class="field">My status
          <select id="fMyStatus">${Object.entries(MYSTATUS_LABELS).map(([k, v]) => `<option value="${k}" ${w.myStatus === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        </label>
        <label class="field">Publisher status
          <select id="fPubStatus">${Object.entries(PUBSTATUS_LABELS).map(([k, v]) => `<option value="${k}" ${w.pubStatus === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        </label>
        <label class="field span2">Tags (comma separated)<input id="fTags" value="${esc((w.tags || []).join(', '))}"></label>
        <label class="field span2">Description<textarea id="fDescription">${esc(w.description || '')}</textarea></label>
        <label class="field">Volumes JP<input type="number" id="fVolJP" value="${w.totalVolumesJP ?? ''}" placeholder="e.g. 10"></label>
        <label class="field">${esc(volLabel(w.language))}<input type="number" id="fVolumes" value="${w.totalVolumes ?? ''}" placeholder="e.g. 9"></label>
        ${inlineIt ? inlineItemFields(inlineIt, w) : `<label class="field">Notes<input id="fNotes" value="${esc(w.notes || '')}"></label>`}
        <div class="work-actions">
          <button class="btn btn-primary" id="btnSave"><span class="ms">save</span> Save</button>
          <button class="btn" id="btnLookup"><span class="ms">manage_search</span> Look up / complement</button>
          ${['manga', 'hq', 'light-novel'].includes(w.type) ? `<button class="btn" id="btnLookupIsbns"><span class="ms">storefront</span> Look up ISBN</button>` : ''}
          <button class="btn" id="btnAnilist"><span class="ms">link</span> AniList</button>
          ${w.anilistId ? `<a class="btn" href="https://anilist.co/manga/${esc(w.anilistId)}/" target="_blank" rel="noopener"><span class="ms">open_in_new</span> AniList page</a>` : ''}
          ${w.bbmUrl ? `<a class="btn" href="${esc(w.bbmUrl)}" target="_blank" rel="noopener"><span class="ms">language</span> BBM page</a>` : ''}
          <span class="spacer" style="flex:1"></span>
          <button class="btn btn-danger" id="btnDelete"><span class="ms">delete</span> Delete work</button>
        </div>
      </div>
    </div>

    ${inlineIt ? '' : `
    <h2><span class="ms">menu_book</span> ${isStandaloneBook(w, its) ? 'Book' : 'Volumes / Books'} <span class="muted small">(${its.length} listed — ${its.filter((i) => i.owned).length} owned${target > its.length ? ` · ${volLabel(w.language)} = ${target}` : ''})</span></h2>
    <div class="items-grid">
      ${its.map((i) => itemCard(i)).join('')}
      ${virtuals.map((n) => virtualCard(n)).join('')}
      ${its.length === 0 && !virtuals.length ? '<div class="muted small">No volumes listed yet. Add below, import from BBM checklist, or look up an ISBN.</div>' : ''}
    </div>

    <div class="add-panel">
      <b>Add volume / book</b>
      <div class="row">
        <input id="newNumber" type="number" min="1" placeholder="Volume #" style="width:90px">
        <input id="newTitle" placeholder="Title (for books in a collection)" style="width:220px">
        <input id="newIsbn" placeholder="ISBN (optional)" style="width:150px">
        <input id="newStorage" placeholder="Storage (e.g. Box 2)" style="width:150px">
        <button class="btn btn-primary" id="btnAddItem"><span class="ms">add</span> Add</button>
      </div>
      <div class="row">
        <input id="isbnLookup" placeholder="Or lookup by ISBN…" style="width:180px">
        <button class="btn" id="btnIsbnLookup"><span class="ms">search</span> ISBN lookup</button>
        <input id="bbmSlugInput" placeholder="Or add from BBM by slug (medalist)" style="width:240px">
        <button class="btn" id="btnBbmSlug"><span class="ms">language</span> Add from BBM</button>
      </div>
      ${w.bbmSlug ? `<div class="row">
        <button class="btn" id="btnBbmSync"><span class="ms">sync</span> Sync missing volumes from BBM checklist</button>
        ${w.anilistId ? `<button class="btn" id="btnAnilistVols"><span class="ms">flag</span> Add missing JP volumes (AniList)</button>` : ''}
      </div>` : (w.anilistId ? `<div class="row"><button class="btn" id="btnAnilistVols"><span class="ms">flag</span> Add missing JP volumes (AniList)</button></div>` : '')}
    </div>`}`;

  $('#btnSave').onclick = () => saveWork(w.id);
  $('#fCover').addEventListener('change', (e) => saveWork(w.id, { coverUrl: e.target.value }));
  $('#btnDelete').onclick = async () => {
    if (await confirmModal('Delete work', `Delete "${w.title}" and all its volumes/books? This cannot be undone.`, { okLabel: 'Delete', danger: true })) {
      await api(`/api/works/${w.id}`, { method: 'DELETE' });
      toast('Work deleted', 'success');
      location.hash = '#/';
    }
  };
  if (!inlineIt) {
    $('#btnAddItem').onclick = async () => {
      const number = parseInt($('#newNumber').value, 10) || null;
      const title = $('#newTitle').value.trim();
      if (number == null && !title) return toast('Enter a volume number or a title', 'error');
      await api(`/api/works/${w.id}/items`, { method: 'POST', body: { number, title, isbn: $('#newIsbn').value.trim(), storage: $('#newStorage').value.trim(), owned: true } });
      toast('Added', 'success');
      await refresh(); renderWork(w.id);
    };
    $('#btnIsbnLookup').onclick = async () => {
      const isbn = $('#isbnLookup').value.trim();
      if (!isbn) return toast('Enter an ISBN', 'error');
      try {
        const r = await api(`/api/works/${w.id}/items/lookup-isbn`, { method: 'POST', body: { isbn } });
        if (!r.ok) return toast(r.error || 'Not found', 'error');
        toast(`Added "${r.item.title || 'item'}"`, 'success');
        await refresh(); renderWork(w.id);
      } catch (e) { toast(e.message, 'error'); }
    };
    $('#btnBbmSlug').onclick = async () => {
      const slug = $('#bbmSlugInput').value.trim().toLowerCase();
      if (!slug) return toast('Enter a BBM slug', 'error');
      try {
        const r = await api('/api/bbm/import', { method: 'POST', body: { slug } });
        if (!r.ok) return toast(r.error || 'Already imported?', 'error');
        toast(`Imported "${r.work.title}" with ${r.imported} volumes`, 'success');
        await refresh(); renderWork(r.work.id);
      } catch (e) { toast(e.message, 'error'); }
    };
    if (w.bbmSlug) $('#btnBbmSync').onclick = () => syncBbm(w);
    if (w.anilistId) $('#btnAnilistVols').onclick = () => syncAnilistVols(w);
  }
  if (inlineIt) bindInlineItem(w, inlineIt);
  $('#btnAnilist').onclick = () => linkAnilist(w);
  $('#btnLookup').onclick = () => lookupComplement(w);
  const btnLookupIsbns = $('#btnLookupIsbns');
  if (btnLookupIsbns) btnLookupIsbns.onclick = async () => {
    const r = await api(`/api/works/${w.id}/fill-isbns`, { method: 'POST' });
    toast(`${r.pending} empty ISBN field(s) to look up — they will fill in as found.`, 'info');
    setTimeout(async () => { await refresh(); renderWork(w.id); }, 12000);
  };

  $$('.item-card:not(.virtual)', app).forEach((card) => bindItemCard(card, w));
  $$('.item-card.virtual', app).forEach((card) => bindVirtualCard(card, w, target));
}

function itemCard(i) {
  const volLabel = i.number != null ? `Vol. ${i.number}` : 'Book';
  return `
  <div class="item-card ${i.owned ? '' : 'missing'}" data-id="${esc(i.id)}">
    <div class="item-head">
      <span class="item-num"><span class="owned-dot ${i.owned ? 'yes' : 'no'}"></span>${esc(volLabel)}</span>
    </div>
    <input data-f="title" placeholder="Title (e.g. book name)" value="${esc(i.title || '')}" ${i.owned ? '' : 'style="opacity:.6"'}>
    <div class="item-row">
      <input data-f="isbn" placeholder="ISBN" value="${esc(i.isbn || '')}" style="flex:1">
      <button class="btn btn-small" data-find-isbn title="Find this volume's ISBN"><span class="ms">search</span></button>
    </div>
    <div class="item-row">
      <div class="qty">
        <button data-q="-1">−</button><span>${i.quantity || 0}</span><button data-q="+1">＋</button>
      </div>
      <input data-f="storage" placeholder="Storage" value="${esc(i.storage || '')}" title="Where is it stored?">
    </div>
    <div class="owned-row">
      <label class="check-field">
        <input type="checkbox" data-owned ${i.owned ? 'checked' : ''}>
        <span>${i.owned ? 'Owned' : 'Missing'}</span>
      </label>
      <button class="delete" title="Delete this volume"><span class="ms">delete</span></button>
    </div>
    ${i.releasedBR || i.plannedBR || i.releasedJP || i.edition ? `<div class="released">${i.edition ? '<b>' + esc(i.edition) + '</b>' + (i.releasedBR || i.plannedBR || i.releasedJP ? ' · ' : '') : ''}${i.releasedBR ? '🇧🇷 ' + esc(i.releasedBR) : ''}${i.plannedBR ? '· planned ' + esc(i.plannedBR) : ''}${i.releasedJP ? '· JP ' + esc(i.releasedJP) : ''}${i.priceBR ? ' · ' + esc(i.priceBR) : ''}</div>` : ''}
  </div>`;
}

function inlineItemFields(it, w) {
  const info = [it.edition, it.releasedBR ? 'released ' + it.releasedBR : '', it.priceBR].filter(Boolean).join(' · ');
  return `
    <label class="field">ISBN<input id="iIsbn" value="${esc(it.isbn || '')}" placeholder="ISBN of this volume"></label>
    <label class="field">Quantity<input id="iQty" type="number" min="0" value="${it.quantity ?? 1}"></label>
    <label class="field">Storage<input id="iStorage" value="${esc(it.storage || '')}" placeholder="Box 2, wardrobe…"></label>
    <label class="field">Notes<input id="fNotes" value="${esc(w.notes || '')}" placeholder="—"></label>
    <div class="owned-line span2" style="margin-top:6px">
      <label class="check-field"><input type="checkbox" id="iOwned" ${it.owned ? 'checked' : ''}><span>Owned</span></label>
      ${info ? `<span class="corner-info"><span class="ms">info</span>${esc(info)}</span>` : ''}
    </div>
  `;
}

function bindInlineItem(w, it) {
  const patch = async (fields) => {
    try {
      await api(`/api/items/${it.id}`, { method: 'PATCH', body: fields });
      await refresh();
    } catch (e) { toast(e.message, 'error'); }
  };
  $('#iIsbn').addEventListener('change', (e) => patch({ isbn: e.target.value.trim() }).then(() => renderWork(w.id)));
  $('#iQty').addEventListener('change', (e) => patch({ quantity: parseInt(e.target.value, 10) || 0 }).then(() => renderWork(w.id)));
  $('#iStorage').addEventListener('change', (e) => patch({ storage: e.target.value.trim() }).then(() => renderWork(w.id)));
  $('#iOwned').addEventListener('change', (e) => patch({ owned: e.target.checked }).then(() => renderWork(w.id)));
}

function virtualCard(n) {
  return `
  <div class="item-card virtual missing" data-vn="${n}">
    <div class="item-head">
      <span class="item-num"><span class="owned-dot no"></span>Vol. ${n}</span>
    </div>
    <div class="released">Auto-generated — not in your collection yet</div>
    <div class="item-row">
      <button class="btn btn-small btn-primary" data-own><span class="ms">task_alt</span> I own this</button>
      <button class="btn btn-small" data-find-isbn title="Find the ISBN on Amazon"><span class="ms">search</span> ISBN</button>
    </div>
  </div>`;
}

function bindVirtualCard(card, w, target) {
  const n = parseInt(card.dataset.vn, 10);
  const mangalike = ['manga', 'hq', 'light-novel'].includes(w.type);
  const volTitle = mangalike ? `${w.title} ${n}` : '';
  card.querySelector('[data-own]').onclick = async () => {
    try {
      await api(`/api/works/${w.id}/items`, { method: 'POST', body: { number: n, title: volTitle, owned: true, quantity: 1 } });
      toast(`Vol. ${n} marked as owned`, 'success');
      await refresh(); renderWork(w.id);
    } catch (e) { toast(e.message, 'error'); }
  };
  card.querySelector('[data-find-isbn]').onclick = async () => {
    const btn = card.querySelector('[data-find-isbn]');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    try {
      const r = await api(`/api/lookup/isbn/find?title=${encodeURIComponent(w.title)}&volume=${n}`);
      if (!r.ok) { toast(r.error || 'ISBN not found', 'error'); btn.disabled = false; btn.innerHTML = '<span class="ms">search</span> ISBN'; return; }
      await api(`/api/works/${w.id}/items`, { method: 'POST', body: { number: n, isbn: r.isbn13 || r.isbn10 || '', title: volTitle || r.title || '', owned: false } });
      toast(`ISBN ${r.isbn13 || r.isbn10} found on ${r.source === 'amazon' ? 'Amazon' : esc(r.source)} and saved to Vol. ${n}`, 'success');
      await refresh(); renderWork(w.id);
    } catch (e) {
      toast(e.message, 'error');
      btn.disabled = false; btn.innerHTML = '<span class="ms">search</span> ISBN';
    }
  };
}

function bindItemCard(card, w) {
  const id = card.dataset.id;
  const patch = async (fields, silent = false) => {
    try {
      await api(`/api/items/${id}`, { method: 'PATCH', body: fields });
      await refresh();
      if (!silent) renderWork(w.id);
    } catch (e) { toast(e.message, 'error'); }
  };
  card.querySelector('.delete').onclick = async () => {
    if (await confirmModal('Remove entry', 'Remove this volume/book entry?', { okLabel: 'Remove', danger: true })) {
      await api(`/api/items/${id}`, { method: 'DELETE' });
      await refresh(); renderWork(w.id);
    }
  };
  card.querySelector('[data-f="title"]').addEventListener('change', (e) => patch({ title: e.target.value.trim() }));
  card.querySelector('[data-f="isbn"]').addEventListener('change', (e) => patch({ isbn: e.target.value.trim() }));
  card.querySelector('[data-f="storage"]').addEventListener('change', (e) => patch({ storage: e.target.value.trim() }, true));
  card.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => {
    const it = S.items.find((x) => x.id === id);
    const next = Math.max(0, (it.quantity || 0) + parseInt(b.dataset.q, 10));
    patch({ quantity: next }, true).then(() => renderWork(w.id));
  }));
  card.querySelector('[data-owned]').addEventListener('change', (e) => patch({ owned: e.target.checked }).then(() => renderWork(w.id)));
  card.querySelector('[data-find-isbn]').onclick = async () => {
    const btn = card.querySelector('[data-find-isbn]');
    const it = S.items.find((x) => x.id === id);
    if (it.number == null) return toast('This entry has no volume number to search for', 'error');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    try {
      const r = await api(`/api/lookup/isbn/find?title=${encodeURIComponent(w.title)}&volume=${it.number}`);
      if (!r.ok) { toast(r.error || 'ISBN not found', 'error'); btn.disabled = false; btn.innerHTML = '<span class="ms">search</span>'; return; }
      await api(`/api/items/${id}`, { method: 'PATCH', body: { isbn: r.isbn13 || r.isbn10 || '' } });
      toast(`ISBN ${r.isbn13 || r.isbn10} saved to Vol. ${it.number}`, 'success');
      await refresh(); renderWork(w.id);
    } catch (e) {
      toast(e.message, 'error');
      btn.disabled = false; btn.innerHTML = '<span class="ms">search</span>';
    }
  };
}

async function saveWork(id, extra = {}) {
  const w = S.works.find((x) => x.id === id) || {};
  const fields = {
    ...extra,
    title: $('#fTitle').value.trim(),
    originalTitle: $('#fOriginalTitle').value.trim(),
    author: $('#fAuthor').value.trim(),
    publisher: $('#fPublisher').value.trim(),
    publisherOriginal: $('#fPublisherOriginal').value.trim(),
    type: $('#fType').value,
    language: $('#fLanguage').value,
    myStatus: $('#fMyStatus').value,
    pubStatus: $('#fPubStatus').value,
    tags: $('#fTags').value.split(',').map((t) => t.trim()).filter(Boolean),
    description: $('#fDescription').value.trim(),
    totalVolumesJP: $('#fVolJP').value ? parseInt($('#fVolJP').value, 10) : null,
    totalVolumes: $('#fVolumes').value ? parseInt($('#fVolumes').value, 10) : null,
    totalVolumesBR: w.language === 'pt-BR' && $('#fVolumes').value ? parseInt($('#fVolumes').value, 10) : (w.totalVolumesBR ?? null),
    notes: $('#fNotes').value.trim(),
  };
  try {
    await api(`/api/works/${id}`, { method: 'PATCH', body: fields });
    await refresh();
    toast('✓ Saved successfully', 'success', 4000);
    renderWork(id); // re-render so the saved values are visible immediately
  } catch (e) { toast(e.message, 'error'); }
}

async function syncBbm(w) {
  try {
    const [pureSlug, edLabel] = (w.bbmSlug || '').split('::');
    const data = await api('/api/bbm/title', { method: 'POST', body: { slug: pureSlug, force: true } });
    const vols = edLabel ? data.volumes.filter((v) => v.edition === edLabel) : data.volumes;
    const existing = new Set(itemsOf(w.id).map((i) => `${i.edition || ''}|${i.number}`));
    const missing = vols.filter((v) => !existing.has(`${v.edition || ''}|${v.number}`));
    if (!missing.length) return toast('No new volumes on the BBM checklist', 'info');
    const rows = missing.map((v, idx) => `
      <label style="display:flex;gap:8px;align-items:center;padding:6px 0">
        <input type="checkbox" data-vol="${idx}" ${v.releasedBR ? 'checked' : ''}>
        <b>#${v.number}</b>
        <span class="muted small">${v.edition ? '<b>' + esc(v.edition) + '</b> · ' : ''}${v.releasedBR ? '🇧🇷 ' + esc(v.releasedBR) : v.plannedBR ? 'planned ' + esc(v.plannedBR) : ''}${v.releasedJP ? ' · JP ' + esc(v.releasedJP) : ''}${v.priceBR ? ' · ' + esc(v.priceBR) : ''}</span>
      </label>`).join('');
    const root = $('#modalRoot');
    root.innerHTML = `
      <div class="modal-backdrop"><div class="modal">
        <h3>BBM checklist — missing volumes</h3>
        <p class="muted small">Check the volumes to add to "${esc(w.title)}". Released volumes are pre-checked.</p>
        ${rows}
        <label class="small" style="display:flex;gap:6px;align-items:center;margin-top:10px">
          <input type="checkbox" id="markOwned"> Mark checked volumes as owned (qty 1)
        </label>
        <div class="modal-actions">
          <button class="btn" data-act="cancel">Cancel</button>
          <button class="btn btn-primary" data-act="ok">Add volumes</button>
        </div>
      </div></div>`;
    $('[data-act="cancel"]', root).onclick = () => { root.innerHTML = ''; };
    $('[data-act="ok"]', root).onclick = async () => {
      const marked = $('#markOwned', root).checked;
      let count = 0;
      for (const cb of $$('input[data-vol]:checked', root)) {
        const v = missing[parseInt(cb.dataset.vol, 10)];
        if (!v) continue;
        await api(`/api/works/${w.id}/items`, {
          method: 'POST',
          body: {
            number: v.number,
            title: ['manga', 'hq', 'light-novel'].includes(w.type) ? `${data.title} ${v.number}` : '',
            owned: v.releasedBR && marked,
            releasedBR: v.releasedBR || '', plannedBR: v.plannedBR || '', releasedJP: v.releasedJP || '', priceBR: v.priceBR || '', edition: v.edition || '',
          },
        });
        count++;
      }
      root.innerHTML = '';
      toast(`Added ${count} volumes — use "Look up ISBN" to fill their ISBNs.`, 'success');
      await refresh(); renderWork(w.id);
    };
  } catch (e) { toast(e.message, 'error'); }
}

async function syncAnilistVols(w) {
  try {
    const media = await api(`/api/anilist/${w.anilistId}`);
    if (!media || !media.volumes) return toast('No volume count available on AniList', 'error');
    const existing = new Set(itemsOf(w.id).map((i) => i.number));
    const missing = [];
    for (let n = 1; n <= media.volumes; n++) if (!existing.has(n)) missing.push(n);
    if (!missing.length) return toast('No missing JP volumes (list already complete)', 'info');
    const answer = await promptModal(`Add ${missing.length} missing volumes`, [
      { key: 'from', label: `From volume (1–${media.volumes})`, type: 'number', value: String(Math.min(...missing)) },
      { key: 'to', label: `To volume (1–${media.volumes})`, type: 'number', value: String(Math.max(...missing)) },
    ], 'Add as missing');
    if (!answer) return;
    const from = Math.max(1, parseInt(answer.from, 10) || 1);
    const to = Math.min(media.volumes, parseInt(answer.to, 10) || media.volumes);
    let count = 0;
    for (let n = from; n <= to; n++) {
      if (existing.has(n)) continue;
      await api(`/api/works/${w.id}/items`, { method: 'POST', body: { number: n, owned: false } });
      count++;
    }
    toast(`Added ${count} missing volumes (not owned)`, 'success');
    await refresh(); renderWork(w.id);
  } catch (e) { toast(e.message, 'error'); }
}

async function linkAnilist(w) {
  const root = $('#modalRoot');
  root.innerHTML = `
    <div class="modal-backdrop"><div class="modal">
      <h3>Link AniList entry</h3>
      <div class="flex"><input id="alq" placeholder="Search title…" style="flex:1"><button class="btn btn-primary" id="alSearch">Search</button></div>
      <div id="alResults" class="mt"></div>
      <div class="modal-actions"><button class="btn" data-act="cancel">Close</button></div>
    </div></div>`;
  $('[data-act="cancel"]', root).onclick = () => { root.innerHTML = ''; };
  const doSearch = async () => {
    const q = $('#alq', root).value.trim();
    if (!q) return;
    $('#alResults', root).innerHTML = '<span class="spinner"></span> Searching…';
    try {
      const res = await api(`/api/search/anilist?q=${encodeURIComponent(q)}&type=MANGA`);
      $('#alResults', root).innerHTML = res.map((r) => `
        <div class="result">
          ${r.coverUrl ? coverImg(r.coverUrl) : coverPh()}
          <div class="meta"><b>${esc(r.title)}</b>
            <div class="small">${esc(r.format || '')} · ${esc(r.status || '')} · ${r.volumes ? r.volumes + ' vols' : '?'}${r.titleRomaji || r.titleNative ? ' · ' + esc(r.titleRomaji || r.titleNative) : ''}</div>
          </div>
          <div class="actions"><button class="btn btn-small btn-primary" data-link="${r.id}">Link</button></div>
        </div>`).join('') || '<div class="muted">No results</div>';
      $$('[data-link]', root).forEach((b) => b.onclick = async () => {
        const r = res.find((x) => x.id === parseInt(b.dataset.link, 10));
        await api(`/api/works/${w.id}`, { method: 'PATCH', body: {
          anilistId: r.id, coverUrl: w.coverUrl || r.coverUrl,
          description: w.description || r.description,
          tags: w.tags?.length ? w.tags : [...(r.genres || []), ...(r.tags || [])].slice(0, 20),
          pubStatus: w.pubStatus === 'unknown' ? ({ RELEASING: 'ongoing', FINISHED: 'completed', HIATUS: 'hiatus', CANCELLED: 'dropped' }[r.status] || 'unknown') : w.pubStatus,
          totalVolumesJP: w.totalVolumesJP ?? r.volumes,
        }});
        root.innerHTML = '';
        toast(`Linked to AniList #${r.id}`, 'success');
        await refresh(); renderWork(w.id);
      });
    } catch (e) { $('#alResults', root).textContent = e.message; }
  };
  $('#alSearch', root).onclick = doSearch;
  $('#alq', root).addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
}

async function lookupComplement(w) {
  const root = $('#modalRoot');
  root.innerHTML = `
    <div class="modal-backdrop"><div class="modal">
      <h3><span class="ms" style="color:var(--violet)">manage_search</span> Look up "${esc(w.title)}"</h3>
      <div class="flex">
        <input id="lq" value="${esc(w.title)}" style="flex:1">
        <button class="btn btn-primary" id="lSearch"><span class="ms">search</span> Search</button>
      </div>
      <div class="hint mt"><span class="ms">info</span> Searches AniList, MangaUpdates, BBM and book databases. Pick a result: empty fields are filled, and the chosen source's description, original title, authors, publishers, volume counts and links are applied (your existing tags are kept).</div>
      <div id="lRes" class="mt"></div>
      <div class="modal-actions"><button class="btn" data-act="close">Close</button></div>
    </div></div>`;
  $('[data-act="close"]', root).onclick = () => { root.innerHTML = ''; };
  $('.modal-backdrop', root).onclick = (e) => { if (e.target === $('.modal-backdrop', root)) root.innerHTML = ''; };
  const run = async () => {
    const q = $('#lq', root).value.trim();
    if (!q) return;
    $('#lRes', root).innerHTML = '<span class="spinner"></span> Searching AniList, MangaUpdates, BBM and book databases…';
    try {
      const cands = await api(`/api/works/${w.id}/lookup?q=${encodeURIComponent(q)}`);
      if (!cands.length) { $('#lRes', root).innerHTML = '<div class="muted small">No results found for this title.</div>'; return; }
      $('#lRes', root).classList.toggle('grid-mode', cands.length > 1);
      $('#lRes', root).innerHTML = cands.map((c) => `
        <div class="result">
          ${c.coverUrl ? coverImg(c.coverUrl) : coverPh()}
          <div class="meta">
            <b>${esc(c.title)}</b>
            ${c.originalTitle && norm(c.originalTitle) !== norm(c.title) ? `<div class="small">Original: ${esc(c.originalTitle)}</div>` : ''}
            <div class="small">${esc(c.author || '')}${c.author && c.publisher ? ' · ' : ''}${esc(c.publisher || '')}${c.year ? ' · ' + esc(c.year) : ''}</div>
            <div class="tags"><span class="badge-sm st-planned">${esc(c.source)}</span>${(c.tags || []).slice(0, 5).map((t) => `<span class="badge-sm">${esc(t)}</span>`).join('')}</div>
          </div>
          <div class="actions"><button class="btn btn-small btn-primary" data-use="${esc(c.source + '::' + c.sourceId)}"><span class="ms">auto_awesome</span> Use this data</button></div>
        </div>`).join('');
      $$('[data-use]', root).forEach((b) => b.onclick = async () => {
        const key = b.dataset.use;
        const cand = cands.find((c) => (c.source + '::' + c.sourceId) === key);
        if (!cand) return;
        b.disabled = true;
        try {
          const r = await api(`/api/works/${w.id}/enrich-apply`, { method: 'POST', body: { candidate: cand } });
          toast(r.filled.length ? `Filled from ${cand.source}: ${r.filled.join(', ')}` : 'Nothing empty to fill from this result', r.filled.length ? 'success' : 'info');
          root.innerHTML = '';
          await refresh(); renderWork(w.id);
        } catch (e) { toast(e.message, 'error'); b.disabled = false; }
      });
    } catch (e) { $('#lRes', root).textContent = e.message; }
  };
  $('#lSearch', root).onclick = run;
  $('#lq', root).addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
  run();
}

// ---------- add work ----------
function renderAdd() {
  const app = $('#app');
  app.innerHTML = `
    <a class="back-link" href="#/"><span class="ms">arrow_back</span> Back to library</a>
    <div class="page-title"><h1><span class="ms filled" style="color:var(--accent)">add_circle</span> Add work</h1></div>
    <div class="tabs">
      <button data-tab="search-manga" class="active"><span class="ms">travel_explore</span> Search manga (AniList + MangaUpdates)</button>
      <button data-tab="search-book"><span class="ms">menu_book</span> Search books (Google + Open Library)</button>
      <button data-tab="isbn"><span class="ms">pin</span> ISBN lookup (BrasilAPI + global)</button>
      <button data-tab="bbm"><span class="ms">language</span> Brazilian manga catalog (BBM)</button>
      <button data-tab="manual"><span class="ms">edit_note</span> Manual</button>
    </div>
    <div id="addBody"></div>`;

  const tabs = { 'search-manga': renderAddAnilist, 'search-book': renderAddGoogle, isbn: renderAddIsbn, bbm: renderAddBbm, manual: renderAddManual };
  const activate = (k) => {
    $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === k));
    tabs[k]();
  };
  $$('.tabs button').forEach((b) => b.onclick = () => activate(b.dataset.tab));
  activate('search-manga');
}

function searchBox(onSearch, placeholder) {
  return `
    <div class="flex mb">
      <input id="sQ" placeholder="${esc(placeholder)}" style="flex:1;max-width:440px">
      <button class="btn btn-primary" id="sBtn"><span class="ms">search</span> Search</button>
    </div>
    <div id="sRes" class="result-list"></div>`;
}

function renderAddAnilist() {
  const body = $('#addBody');
  body.innerHTML = searchBox('', 'Search manga by title (e.g. Medalist, One Piece)…');
  const run = async () => {
    const q = $('#sQ').value.trim();
    if (!q) return;
    $('#sRes').innerHTML = '<span class="spinner"></span> Searching AniList and MangaUpdates…';
    try {
      const res = await api(`/api/search/manga?q=${encodeURIComponent(q)}`);
      $('#sRes').classList.toggle('grid-mode', res.length > 1);
      $('#sRes').innerHTML = res.map((r) => mangaResultRow(r)).join('') || '<div class="muted">No results</div>';
      bindMangaAddButtons(res);
    } catch (e) { $('#sRes').textContent = e.message; }
  };
  $('#sBtn').onclick = run;
  $('#sQ').addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
}

function mangaResultRow(r) {
  const isAnilist = r.source === 'anilist';
  const orig = r.titleRomaji || r.titleNative || r.originalTitle || '';
  return `
  <div class="result" data-id="${esc(r.id)}" data-source="${esc(r.source)}">
    ${r.coverUrl ? coverImg(r.coverUrl) : coverPh()}
    <div class="meta">
      <b>${esc(r.title)}</b>
      ${orig && norm(orig) !== norm(r.title) ? `<div class="small">Original: ${esc(orig)}</div>` : ''}
      <div class="small">${isAnilist ? esc(r.format || 'Manga') + ' · ' + esc(r.status || '') + ' · ' : esc(r.year ? r.year + ' · ' : '')}source: ${isAnilist ? 'AniList' : 'MangaUpdates'}</div>
      <div class="tags">${(r.genres || r.tags || []).slice(0, 5).map((g) => `<span class="badge-sm">${esc(g)}</span>`).join('')}</div>
    </div>
    <div class="actions" style="flex-direction:row;align-items:center">
      <button class="btn btn-small btn-primary" data-add><span class="ms">add</span> Add</button>
      ${r.siteUrl ? `<a class="btn btn-small" href="${esc(r.siteUrl)}" target="_blank" rel="noopener" title="Open source page"><span class="ms">open_in_new</span></a>` : ''}
    </div>
  </div>`;
}

function bindMangaAddButtons(results) {
  $$('#sRes .result[data-id]').forEach((el) => {
    const id = el.dataset.id;
    const source = el.dataset.source;
    $('[data-add]', el).onclick = async () => {
      try {
        let work;
        if (source === 'anilist') {
          // fetch the single entry to get all fields
          const media = await api(`/api/anilist/${id}`);
          work = await api('/api/works', { method: 'POST', body: {
            title: media.title,
            originalTitle: media.titleRomaji || media.titleNative || '',
            altTitles: [media.titleEnglish, ...(media.synonyms || [])].filter((t) => t && t !== media.title).slice(0, 5),
            coverUrl: media.coverUrl,
            description: media.description,
            anilistId: media.id,
            type: ({ MANGA: 'manga', ONE_SHOT: 'manga', NOVEL: 'novel', LIGHT_NOVEL: 'novel', MANHWA: 'manga', MANHUA: 'manga', ARTBOOK: 'artbook', OEL: 'hq' }[media.format] || 'manga'),
            pubStatus: ({ RELEASING: 'ongoing', FINISHED: 'completed', HIATUS: 'hiatus', CANCELLED: 'dropped', NOT_YET_RELEASED: 'ongoing' }[media.status] || 'unknown'),
            tags: [...(media.genres || []), ...(media.tags || [])].slice(0, 20),
            totalVolumesJP: media.volumes ?? null,
            language: S.settings.defaults?.language || 'pt-BR',
          }});
        } else {
          const r = results.find((x) => String(x.id) === String(id));
          work = await api('/api/works', { method: 'POST', body: {
            title: r.title,
            originalTitle: r.originalTitle || '',
            coverUrl: r.coverUrl,
            description: r.description,
            mangaUpdatesId: r.id,
            type: 'manga',
            pubStatus: 'unknown',
            tags: (r.genres || []).slice(0, 20),
            language: S.settings.defaults?.language || 'pt-BR',
          }});
        }
        toast(`Added "${work.title}"`, 'success');
        location.hash = '#/work/' + work.id;
      } catch (e) { toast(e.message, 'error'); }
    };
  });
}

function renderAddGoogle() {
  const body = $('#addBody');
  body.innerHTML = searchBox('', 'Search books by title or ISBN (e.g. Hunger Games)…');
  const run = async () => {
    const q = $('#sQ').value.trim();
    if (!q) return;
    $('#sRes').innerHTML = '<span class="spinner"></span>';
    try {
      const res = await api(`/api/search/google?q=${encodeURIComponent(q)}`);
      $('#sRes').classList.toggle('grid-mode', res.length > 1);
      $('#sRes').innerHTML = res.map((r) => `
        <div class="result" data-id="${esc(r.id)}">
          ${r.coverUrl ? coverImg(r.coverUrl) : coverPh()}
          <div class="meta">
            <b>${esc(r.title)}${r.subtitle ? ' — ' + esc(r.subtitle) : ''}</b>
            <div class="small">${esc((r.authors || []).join(', '))} · ${esc(r.publisher || '')}${r.publishedDate ? ' · ' + esc(r.publishedDate) : ''}</div>
            ${r.seriesName ? `<div class="small">Series: <b>${esc(r.seriesName)}</b>${r.seriesNumber ? ' #' + r.seriesNumber : ''}</div>` : ''}
          </div>
          <div class="actions">
            <button class="btn btn-small btn-primary" data-add><span class="ms">add</span> Add</button>
            <button class="btn btn-small" data-addcol><span class="ms">playlist_add</span> Add to collection</button>
          </div>
        </div>`).join('') || '<div class="muted">No results</div>';
      $$('#sRes .result[data-id]').forEach((el) => {
        const r = res.find((x) => x.id === el.dataset.id);
        $('[data-add]', el).onclick = async () => {
          try {
            // title/ISBN already in the library → just mark that volume owned
            const existingWork = findExistingWork(r.seriesName || r.title);
            if (existingWork) {
              return addOrOwnExisting(existingWork, {
                title: r.title, isbn: r.isbn13 || r.isbn10, number: r.seriesNumber ?? 1,
                coverUrl: r.coverUrl, description: r.description, authors: r.authors, publisher: r.publisher,
              });
            }
            const isCollection = !!r.seriesName;
            const work = await api('/api/works', { method: 'POST', body: {
              title: isCollection ? r.seriesName : r.title,
              author: (r.authors || []).join(', '),
              publisher: r.publisher || '',
              coverUrl: r.coverUrl || '',
              description: r.description || '',
              type: 'book',
              language: r.language ? ({ pt: 'pt-BR', es: 'es', en: 'en', ja: 'ja' }[r.language.slice(0, 2)] || 'other') : (S.settings.defaults?.language || 'pt-BR'),
              isCollection,
            }});
            await api(`/api/works/${work.id}/items`, { method: 'POST', body: {
              title: isCollection ? r.title : '',
              number: isCollection ? (r.seriesNumber || 1) : 1,
              isbn: r.isbn13 || r.isbn10 || '',
              owned: true,
            }});
            toast(`Added "${work.title}"`, 'success');
            location.hash = '#/work/' + work.id;
          } catch (e) { toast(e.message, 'error'); }
        };
        $('[data-addcol]', el).onclick = () => addToCollectionModal(r);
      });
    } catch (e) { $('#sRes').textContent = e.message; }
  };
  $('#sBtn').onclick = run;
  $('#sQ').addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
}

function renderAddIsbn() {
  const body = $('#addBody');
  body.innerHTML = `
    <div class="flex mb">
      <input id="sQ" placeholder="Type or paste an ISBN (e.g. 9786525938387)" style="flex:1;max-width:320px">
      <button class="btn btn-primary" id="sBtn"><span class="ms">search</span> Look up</button>
      <button class="btn" id="btnScan" title="Scan a barcode with the camera"><span class="ms">qr_code_scanner</span> Scan</button>
    </div>
    <div class="hint mb"><span class="ms">info</span> Brazilian ISBNs are resolved via <b>BrasilAPI</b> first, then Open Library and Google Books. BR volume titles like “O Verão em que Hikaru Morreu 6” are automatically split into collection + volume.</div>
    <div id="sRes" class="result-list"></div>`;
  const run = async () => {
    const q = $('#sQ').value.trim();
    if (!q) return;
    $('#sRes').innerHTML = '<span class="spinner"></span>';
    try {
      const lu = await api(`/api/lookup/isbn?isbn=${encodeURIComponent(q)}`);
      if (!lu.ok) {
        $('#sRes').classList.remove('grid-mode');
        $('#sRes').innerHTML = `<div class="empty"><span class="big ms filled">search_off</span>${esc(lu.error)}</div>`;
        return;
      }
      $('#sRes').classList.remove('grid-mode'); // single ISBN result
      $('#sRes').innerHTML = isbnResultRow(lu);
      $('[data-add]', body).onclick = () => addFromLookup(lu);
      $('[data-addcol]', body).onclick = () => addToCollectionModal(lu);
    } catch (e) { $('#sRes').textContent = e.message; }
  };
  $('#sBtn').onclick = run;
  $('#btnScan').onclick = () => startBarcodeScan((isbn) => {
    $('#sQ').value = isbn;
    run();
  });
  $('#sQ').addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
}

// camera barcode scanning (mobile) — uses the native BarcodeDetector API.
// Requires a secure context: works on localhost or HTTPS (see the error toast).
function startBarcodeScan(onDetect) {
  if (!('BarcodeDetector' in window)) {
    return toast('Barcode scanning is not supported on this browser. Use Chrome/Edge (Android) or Safari 17+ (iPhone/iPad).', 'error', 6000);
  }
  const root = $('#modalRoot');
  root.innerHTML = `
    <div class="modal-backdrop"><div class="modal scan-modal">
      <h3><span class="ms" style="color:var(--violet)">qr_code_scanner</span> Scan the ISBN barcode</h3>
      <div class="scan-wrap">
        <video id="scanVideo" autoplay playsinline muted></video>
        <div class="scan-overlay"><div class="scan-frame"></div></div>
      </div>
      <p class="muted small mt" id="scanStatus">Point the camera at the barcode on the back of the book…</p>
      <div class="modal-actions"><button class="btn" data-act="cancel">Cancel</button></div>
    </div></div>`;
  const video = $('#scanVideo', root);
  let closed = false;
  let stream = null;
  const close = () => {
    closed = true;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    root.innerHTML = '';
  };
  $('[data-act="cancel"]', root).onclick = close;
  $('.modal-backdrop', root).onclick = (e) => { if (e.target === $('.modal-backdrop', root)) close(); };
  navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
    .then(async (s) => {
      stream = s;
      video.srcObject = s;
      try { await video.play(); } catch {}
      const detector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39'] });
      const tick = async () => {
        if (closed) return;
        try {
          const codes = await detector.detect(video);
          for (const c of codes) {
            const raw = String(c.rawValue || '').replace(/[^0-9Xx]/g, '');
            if (/^\d{10}$|^\d{13}$/.test(raw)) {
              close();
              onDetect(raw);
              return;
            }
          }
        } catch {}
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })
    .catch((e) => {
      const reason = e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError'
        ? 'camera permission was denied'
        : `${e.name || 'error'} — the camera only works on HTTPS or localhost`;
      $('#scanStatus', root).innerHTML = `Could not start the camera: ${esc(reason)}.`;
    });
}

function isbnResultRow(lu) {
  const srcLabels = { brasilapi: '🇧🇷 BrasilAPI', openlibrary: 'Open Library', google: 'Google Books' };
  return `
  <div class="result">
    ${lu.coverUrl ? coverImg(lu.coverUrl) : coverPh()}
    <div class="meta">
      <b>${esc(lu.title)}</b>
      ${lu.seriesName ? `<div class="small">Collection: <b>${esc(lu.seriesName)}</b>${lu.seriesNumber ? ' · volume ' + lu.seriesNumber : ''}</div>` : ''}
      <div class="small">${esc((lu.authors || []).join(', ') || '')}${lu.authors?.length && lu.publisher ? ' · ' : ''}${esc(lu.publisher || '')}${lu.publishedDate ? ' · ' + esc(lu.publishedDate) : ''}</div>
      <div class="tags">${(lu.sources || []).map((s) => `<span class="badge-sm">${srcLabels[s] || esc(s)}</span>`).join('')}</div>
    </div>
    <div class="actions">
      <button class="btn btn-small btn-primary" data-add><span class="ms">add</span> Add</button>
      <button class="btn btn-small" data-addcol><span class="ms">playlist_add</span> Add to collection</button>
    </div>
  </div>`;
}

// find an existing work whose title matches (exact normalized, else containment)
function findExistingWork(title) {
  const q = norm(title);
  if (!q || q.length < 4) return null;
  let best = null;
  for (const w of S.works) {
    for (const t of [w.title, w.originalTitle, ...(w.altTitles || [])]) {
      const n = norm(t);
      if (!n || n.length < 4) continue;
      if (n === q) return w;
      if (q.includes(n) || n.includes(q)) best = best || w;
    }
  }
  return best;
}

// attach a looked-up book/volume to an existing collection (owned) or mark the
// matching card as owned — used by the ISBN tab and the book search tab
async function addOrOwnExisting(existingWork, { title, isbn, number, coverUrl, description, authors, publisher }) {
  const num = number ?? 1;
  const it = S.items.find((i) => i.workId === existingWork.id && i.number === num);
  if (it) {
    await api(`/api/items/${it.id}`, { method: 'PATCH', body: { owned: true, isbn: it.isbn || (isbn || '') } });
    toast(`"${existingWork.title}" Vol. ${num} marked as owned${isbn && !it.isbn ? ' (ISBN saved)' : ''}`, 'success');
  } else {
    const mangalike = ['manga', 'hq', 'light-novel'].includes(existingWork.type);
    await api(`/api/works/${existingWork.id}/items`, { method: 'POST', body: {
      number: num,
      title: mangalike ? `${existingWork.title} ${num}` : (title || ''),
      isbn: isbn || '',
      owned: true,
    }});
    toast(`Added Vol. ${num} to "${existingWork.title}" as owned`, 'success');
  }
  await refresh();
  location.hash = '#/work/' + existingWork.id;
}

async function addFromLookup(lu) {
  try {
    const existing = S.items.find((i) => i.isbn && String(i.isbn).replace(/[^0-9Xx]/g, '') === String(lu.isbn13 || '').replace(/[^0-9Xx]/g, ''));
    if (existing) {
      const w = S.works.find((x) => x.id === existing.workId);
      if (!existing.owned) {
        await api(`/api/items/${existing.id}`, { method: 'PATCH', body: { owned: true } });
        await refresh();
        toast(`"${w?.title || 'Work'}" Vol. ${existing.number} marked as owned`, 'success');
      } else {
        toast(`This ISBN is already in your library and owned (${w?.title || 'another work'}).`, 'error');
      }
      if (w) location.hash = '#/work/' + w.id;
      return;
    }
    // title match → just mark that volume as owned (and save the ISBN if missing)
    const existingWork = findExistingWork(lu.seriesName || lu.title);
    if (existingWork) {
      return addOrOwnExisting(existingWork, {
        title: lu.title, isbn: lu.isbn13, number: lu.seriesNumber ?? 1,
        coverUrl: lu.coverUrl, description: lu.description, authors: lu.authors, publisher: lu.publisher,
      });
    }
    const isCollection = !!lu.seriesName;
    const work = await api('/api/works', { method: 'POST', body: {
      title: isCollection ? lu.seriesName : lu.title,
      author: (lu.authors || []).join(', '),
      publisher: lu.publisher || '',
      coverUrl: lu.coverUrl || '',
      description: lu.description || '',
      type: isCollection && (lu.sources || []).includes('brasilapi') ? 'manga' : 'book',
      language: lu.language || 'pt-BR',
      isCollection,
    }});
    await api(`/api/works/${work.id}/items`, { method: 'POST', body: {
      title: isCollection ? lu.title : '',
      number: isCollection ? (lu.seriesNumber || 1) : 1,
      isbn: lu.isbn13 || '',
      owned: true,
    }});
    // complement empty fields from the other sources automatically
    const enr = await api(`/api/works/${work.id}/enrich`, { method: 'POST' }).catch(() => null);
    const filledCount = (enr?.applied || []).reduce((s, a) => s + (a.fields?.length || 0), 0);
    toast(`Added "${work.title}"${filledCount ? ` — ${filledCount} field(s) completed from other sources` : ''}`, 'success');
    location.hash = '#/work/' + work.id;
  } catch (e) { toast(e.message, 'error'); }
}

// "+ Add to collection": pick an existing collection + volume number
function addToCollectionModal(data) {
  const root = $('#modalRoot');
  const works = [...S.works].sort((a, b) => a.title.localeCompare(b.title, 'pt'));
  root.innerHTML = `
    <div class="modal-backdrop"><div class="modal">
      <h3><span class="ms" style="color:var(--violet)">playlist_add</span> Add to collection</h3>
      <div class="flex mb">
        <input id="colQ" placeholder="Filter collections…" style="flex:1">
      </div>
      <div id="colList" style="max-height:260px;overflow:auto;display:flex;flex-direction:column;gap:6px"></div>
      <div class="flex mt">
        <label class="field">Volume number<input id="colNum" type="number" min="1" value="1" style="width:110px"></label>
        <span class="muted small">"${esc((data.title || '').slice(0, 60))}" will become a volume of the selected collection.</span>
      </div>
      <div class="modal-actions">
        <button class="btn" data-act="cancel">Cancel</button>
        <button class="btn btn-primary" data-act="ok"><span class="ms">add</span> Add</button>
      </div>
    </div></div>`;
  let selectedId = null;
  const renderList = (q = '') => {
    const nq = norm(q);
    const rows = works.filter((w) => !nq || norm(w.title).includes(nq)).slice(0, 60);
    $('#colList', root).innerHTML = rows.map((w) => `
      <label class="choice-card" data-wid="${esc(w.id)}" style="display:flex;justify-content:space-between;gap:8px;padding:10px 12px">
        <span><b>${esc(w.title)}</b><span class="muted small" style="display:block">${esc(w.type)} · ${itemsOf(w.id).length} volumes</span></span>
        <span class="radio"></span>
        <input type="radio" name="colSel" value="${esc(w.id)}" style="display:none">
      </label>`).join('') || '<div class="muted small">No collections match.</div>';
    $$('.choice-card', root).forEach((c) => c.onclick = () => {
      selectedId = c.dataset.wid;
      $$('.choice-card', root).forEach((x) => x.classList.toggle('active', x.dataset.wid === selectedId));
    });
  };
  $('#colQ', root).addEventListener('input', (e) => renderList(e.target.value));
  renderList();
  $('[data-act="cancel"]', root).onclick = () => { root.innerHTML = ''; };
  $('[data-act="ok"]', root).onclick = async () => {
    if (!selectedId) return toast('Select a collection', 'error');
    const num = parseInt($('#colNum', root).value, 10) || 1;
    const target = S.works.find((w) => w.id === selectedId);
    const its = itemsOf(selectedId);
    const cleanIsbn = String(data.isbn13 || data.isbn || '').replace(/[^0-9Xx]/g, '');
    const byNum = its.find((i) => i.number === num);
    const byIsbn = cleanIsbn ? its.find((i) => i.isbn && String(i.isbn).replace(/[^0-9Xx]/g, '') === cleanIsbn) : null;
    if (byNum || byIsbn) {
      // no duplicates: mark the existing volume as owned instead
      const it = byNum || byIsbn;
      root.innerHTML = '';
      try {
        await api(`/api/items/${it.id}`, { method: 'PATCH', body: { owned: true, isbn: it.isbn || cleanIsbn || '' } });
        await refresh();
        toast(`Vol. ${it.number} was already in "${target.title}" — marked as owned${it.isbn ? '' : ' and ISBN saved'}`, 'success');
        location.hash = '#/work/' + selectedId;
      } catch (e) { toast(e.message, 'error'); }
      return;
    }
    root.innerHTML = '';
    try {
      await api(`/api/works/${selectedId}/items`, { method: 'POST', body: {
        number: num,
        title: data.title || '',
        isbn: cleanIsbn,
        owned: true,
      }});
      toast('Added to the collection', 'success');
      await refresh();
      location.hash = '#/work/' + selectedId;
    } catch (e) { toast(e.message, 'error'); }
  };
}

function renderAddBbm() {
  const body = $('#addBody');
  body.innerHTML = `<div class="flex mb"><span class="spinner"></span> Loading BBM title list…</div>`;
  const load = async (force = false) => {
    body.innerHTML = `<div class="flex mb"><span class="spinner"></span> ${force ? 'Refreshing from blogbbm.com…' : 'Loading BBM title list…'}</div>`;
    try {
      const list = await api('/api/bbm/list', { method: 'POST', body: { force } });
      // exact import → "in library"; partial (multi-edition) → shows how many editions you have
      const inLib = new Set(S.works.filter((w) => w.bbmSlug && !w.bbmSlug.includes('::')).map((w) => w.bbmSlug));
      const partialCounts = new Map();
      S.works.filter((w) => w.bbmSlug?.includes('::')).forEach((w) => {
        const base = w.bbmSlug.split('::')[0];
        partialCounts.set(base, (partialCounts.get(base) || 0) + 1);
      });
      body.innerHTML = `
        <div class="flex mb">
          <input id="bbmQ" placeholder="Filter ${list.count} Brazilian manga titles…" style="flex:1;max-width:420px">
          <button class="btn" id="bbmRefresh"><span class="ms">refresh</span> Refresh from site</button>
        </div>
        <div class="muted small mb">${list.cached ? 'Loaded from cache' : 'Fetched from blogbbm.com'} · ${list.count} titles · <a href="https://blogbbm.com/manga/" target="_blank" rel="noopener">blogbbm.com/manga ↗</a></div>
        <div id="bbmCount" class="muted small mb"></div>
        <div id="bbmRes" class="bbm-grid"></div>`;
      const renderRows = (q = '') => {
        const nq = norm(q);
        const rows = list.titles.filter((t) => !nq || norm(t.title).includes(nq) || norm(t.slug).includes(nq)).slice(0, 200);
        $('#bbmCount').textContent = `Showing ${rows.length}${nq ? ' matches' : ` of ${list.count}`}`;
        $('#bbmRes').innerHTML = rows.map((t) => {
          const have = inLib.has(t.slug);
          const partial = partialCounts.get(t.slug) || 0;
          return `
          <div class="bbm-card" data-slug="${esc(t.slug)}">
            <b class="bbm-title">${esc(t.title)}</b>
            <a class="bbm-url" href="https://blogbbm.com/manga/${esc(t.slug)}/" target="_blank" rel="noopener">blogbbm.com/manga/${esc(t.slug)}/</a>
            <div class="actions">
              ${have ? '<span class="badge-sm st-completed">in library</span>' : `<button class="btn btn-small btn-primary" data-import><span class="ms">add</span> Add</button>`}
              ${partial ? `<span class="badge-sm st-planned">${partial} edition${partial > 1 ? 's' : ''} in library</span>` : ''}
            </div>
          </div>`;
        }).join('') || '<div class="muted">No titles match.</div>';
        $$('#bbmRes .bbm-card[data-slug]').forEach((el) => {
          const slug = el.dataset.slug;
          const btn = $('[data-import]', el);
          if (btn) btn.onclick = async () => {
            btn.disabled = true;
            try {
              await importFromBbm(slug);
            } catch (e) {
              toast(e.message, 'error');
              btn.disabled = false;
            }
          };
        });
      };
      $('#bbmQ').addEventListener('input', (e) => renderRows(e.target.value));
      $('#bbmRefresh').onclick = () => load(true);
      renderRows();
    } catch (e) {
      body.innerHTML = `<div class="muted">Failed to load BBM list: ${esc(e.message)} <button class="btn btn-small" onclick="location.reload()">Retry</button></div>`;
    }
  };
  load(false);
}

// Import from BBM — each selected edition becomes its own collection.
async function importFromBbm(slug, chosenEditions = null, markOwned = false) {
  const doImport = async (editions, owned) => {
    const r = await api('/api/bbm/import', { method: 'POST', body: { slug, editions, markOwned: owned } });
    if (!r.ok) return toast(r.error || 'Already imported', 'error');
    if (r.multi) {
      toast(`Imported ${r.works.length} collections: ${r.works.map((x) => x.title).join(' · ')} — use "Look up ISBN" on each to fill the ISBNs.`, 'success', 6000);
    } else {
      toast(`Imported "${r.work.title}" — ${r.imported} volumes. Use "Look up ISBN" to fill the ISBNs.`, 'success', 6000);
    }
    await refresh();
    location.hash = '#/work/' + r.work.id;
  };
  if (chosenEditions) return doImport(chosenEditions, markOwned);
  // peek at the page to detect editions
  const data = await api('/api/bbm/title', { method: 'POST', body: { slug } });
  const eds = data.editions || [];
  if (eds.length <= 1) return doImport([]);
  const root = $('#modalRoot');
  root.innerHTML = `
    <div class="modal-backdrop"><div class="modal">
      <h3><span class="ms" style="color:var(--violet)">library_books</span> ${esc(data.title)}</h3>
      <p class="muted small">This series has ${eds.length} Brazilian editions. <b>Each selected edition becomes its own collection.</b> Uncheck the ones you don't have.</p>
      ${eds.map((ed, idx) => `
        <label class="choice-card ${idx === 0 ? 'active' : ''}" style="display:block;margin-bottom:8px;padding:12px 40px 12px 14px">
          <input type="checkbox" data-ed="${esc(ed.label)}" checked>
          <span class="radio" style="border-radius:6px"></span>
          <b>${esc(ed.label)}</b>
          <span class="muted small" style="display:block;margin-top:2px">${esc(ed.publisherFull || ed.publisher || '')} · ${ed.volumes.length} volumes${ed.details ? ' · ' + esc(ed.details.slice(0, 80)) + '…' : ''}</span>
        </label>`).join('')}
      <label class="small" style="display:flex;gap:7px;align-items:center;margin-top:10px;cursor:pointer">
        <input type="checkbox" id="edOwned" checked> Mark released volumes as owned (qty 1)
      </label>
      <div class="modal-actions">
        <button class="btn" data-act="cancel">Cancel</button>
        <button class="btn btn-primary" data-act="ok"><span class="ms">add</span> Add selected</button>
      </div>
    </div></div>`;
  $('[data-act="cancel"]', root).onclick = () => { root.innerHTML = ''; };
  $('.modal-backdrop', root).onclick = (e) => { if (e.target === $('.modal-backdrop', root)) root.innerHTML = ''; };
  $$('input[data-ed]', root).forEach((cb) => cb.addEventListener('change', () => {
    cb.closest('.choice-card').classList.toggle('active', cb.checked);
  }));
  $('[data-act="ok"]', root).onclick = async () => {
    const selected = $$('input[data-ed]:checked', root).map((cb) => cb.dataset.ed);
    const owned = $('#edOwned', root)?.checked !== false;
    if (!selected.length) return toast('Select at least one edition', 'error');
    root.innerHTML = '';
    try { await doImport(selected, owned); } catch (e) { toast(e.message, 'error'); }
  };
}

function renderAddManual() {
  const body = $('#addBody');
  const defType = S.settings.defaults?.type || 'manga';
  const defLang = S.settings.defaults?.language || 'pt-BR';
  const TYPE_DESCS = { manga: 'Brazilian & JP manga', hq: 'Comics / graphic novels', novel: 'Prose novel', book: 'Regular book', 'light-novel': 'Japanese light novel', artbook: 'Art & illustration', other: 'Anything else' };
  body.innerHTML = `
    <div class="panel">
      <div class="work-form">
        <label class="field span2">Title *<input id="mTitle" placeholder="e.g. One Piece"></label>
        <label class="field">Author<input id="mAuthor" placeholder="e.g. Eiichiro Oda"></label>
        <label class="field">Publisher<input id="mPublisher" placeholder="e.g. Panini"></label>
        <div class="field span2">Type
          <div class="choice-cards" id="mType">
            ${Object.entries(TYPE_LABELS).map(([k, v]) => `
              <label class="choice-card ${k === defType ? 'active' : ''}">
                <input type="radio" name="mType" value="${k}" ${k === defType ? 'checked' : ''}>
                <span class="radio"></span>
                <span class="label">${esc(v)}</span>
                <span class="desc">${esc(TYPE_DESCS[k] || '')}</span>
              </label>`).join('')}
          </div>
        </div>
        <div class="field span2">Language
          <div class="choice-cards" id="mLang">
            ${Object.entries(LANGUAGE_LABELS).map(([k, v]) => `
              <label class="choice-card ${k === defLang ? 'active' : ''}">
                <input type="radio" name="mLang" value="${k}" ${k === defLang ? 'checked' : ''}>
                <span class="radio"></span>
                <span class="label">${esc(v)}</span>
              </label>`).join('')}
          </div>
        </div>
        <label class="field">My status
          <select id="mMyStatus">${Object.entries(MYSTATUS_LABELS).map(([k, v]) => `<option value="${k}" ${k === 'incomplete' ? 'selected' : ''}>${v}</option>`).join('')}</select>
        </label>
        <label class="field">Publisher status
          <select id="mPubStatus">${Object.entries(PUBSTATUS_LABELS).map(([k, v]) => `<option value="${k}" ${k === 'unknown' ? 'selected' : ''}>${v}</option>`).join('')}</select>
        </label>
        <label class="field span2">Tags (comma separated)<input id="mTags" placeholder="Romance, Shoujo…"></label>
        <label class="field span2">Cover image URL<input id="mCover" placeholder="https://…"></label>
        <label class="field">First volume #<input id="mVol" type="number" min="1" placeholder="optional"></label>
        <label class="field">ISBN<input id="mIsbn" placeholder="optional">
          <span class="hint"><span class="ms">info</span> ISBNs are auto-looked-up (BrasilAPI · Open Library · Google Books) to fill the details.</span>
        </label>
        <div class="work-actions"><button class="btn btn-primary" id="mAdd"><span class="ms">add</span> Create work</button></div>
      </div>
    </div>`;
  // radio-card behavior
  const bindChoiceCards = (wrapId) => {
    $$(`#${wrapId} .choice-card input`).forEach((radio) => radio.addEventListener('change', () => {
      $$(`#${wrapId} .choice-card`).forEach((c) => c.classList.toggle('active', c.querySelector('input').checked));
    }));
  };
  bindChoiceCards('mType');
  bindChoiceCards('mLang');
  $('#mAdd').onclick = async () => {
    const title = $('#mTitle').value.trim();
    if (!title) return toast('Title is required', 'error');
    try {
      const work = await api('/api/works', { method: 'POST', body: {
        title,
        author: $('#mAuthor').value.trim(),
        publisher: $('#mPublisher').value.trim(),
        type: $('#mType input:checked')?.value || defType,
        language: $('#mLang input:checked')?.value || defLang,
        myStatus: $('#mMyStatus').value,
        pubStatus: $('#mPubStatus').value,
        tags: $('#mTags').value.split(',').map((t) => t.trim()).filter(Boolean),
        coverUrl: $('#mCover').value.trim(),
      }});
      const vol = parseInt($('#mVol').value, 10) || null;
      const isbn = $('#mIsbn').value.trim();
      if (vol || isbn) {
        await api(`/api/works/${work.id}/items`, { method: 'POST', body: { number: vol, isbn, owned: true } });
      }
      toast(`Created "${work.title}"`, 'success');
      location.hash = '#/work/' + work.id;
    } catch (e) { toast(e.message, 'error'); }
  };
}

// ---------- import ----------
function renderImport() {
  const app = $('#app');
  const fields = [
    { key: 'title', label: 'Title' }, { key: 'series', label: 'Series / Collection' }, { key: 'volume', label: 'Volume / #' },
    { key: 'isbn', label: 'ISBN' }, { key: 'author', label: 'Author' }, { key: 'publisher', label: 'Publisher' },
    { key: 'type', label: 'Type' }, { key: 'language', label: 'Language' }, { key: 'myStatus', label: 'My Status' },
    { key: 'pubStatus', label: 'Publisher Status' }, { key: 'tags', label: 'Tags' }, { key: 'storage', label: 'Storage / Location' },
    { key: 'quantity', label: 'Quantity' },
  ];
  app.innerHTML = `
    <div class="page-title"><h1>Batch import</h1></div>
    <div class="steps">
      <div class="step panel">
        <h2>1 · Build a template <span class="muted small">(optional)</span></h2>
        <p class="muted small">Select the columns you want in your file. Download a template with a filled example row, then fill your data.</p>
        <div class="field-grid" id="templateFields">
          ${fields.map((f) => `<label><input type="checkbox" value="${f.key}" ${['title', 'volume', 'isbn', 'storage'].includes(f.key) ? 'checked' : ''}> ${esc(f.label)}</label>`).join('')}
        </div>
        <div class="flex">
          <button class="btn" id="tplAll">All fields</button>
          <button class="btn" id="tplIsbn">ISBN only</button>
          <button class="btn btn-primary" id="tplXlsx"><span class="ms">download</span> Download template (.xlsx)</button>
          <button class="btn" id="tplCsv"><span class="ms">download</span> Download template (.csv)</button>
        </div>
      </div>
      <div class="step panel">
        <h2>2 · Upload your file</h2>
        <p class="muted small">
          Accepted: <b>.csv</b> (comma, semicolon or tab), <b>.xlsx</b>. Rows with an <b>ISBN</b> are looked up automatically (Open Library / Google Books).
          Rows with <b>Title</b> (and optionally Volume) are matched against your collection first, then searched on AniList / Google Books.
          A <b>Series</b> column groups books into a collection (e.g. "Hunger Games").
        </p>
        <div class="dropzone" id="drop"><span class="ms">upload_file</span><br>Drop your file here or click to choose</div>
        <input type="file" id="fileInput" accept=".csv,.tsv,.txt,.xlsx,.xlsm" hidden>
        <div class="flex">
          <label class="field">Default type
            <select id="impType">${Object.entries(TYPE_LABELS).map(([k, v]) => `<option value="${k}" ${k === (S.settings.defaults?.type || 'manga') ? 'selected' : ''}>${v}</option>`).join('')}</select>
          </label>
          <label class="field">Default language
            <select id="impLang">${Object.entries(LANGUAGE_LABELS).map(([k, v]) => `<option value="${k}" ${k === (S.settings.defaults?.language || 'pt-BR') ? 'selected' : ''}>${v}</option>`).join('')}</select>
          </label>
          <label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="impMeta" checked> Search online metadata</label>
        </div>
        <div id="importResult"></div>
      </div>
    </div>`;

  $('#tplAll').onclick = () => $$('#templateFields input').forEach((c) => { c.checked = true; });
  $('#tplIsbn').onclick = () => $$('#templateFields input').forEach((c) => { c.checked = c.value === 'isbn'; });
  const downloadTemplate = (format) => {
    const keys = $$('#templateFields input:checked').map((c) => c.value);
    if (!keys.length) return toast('Select at least one field', 'error');
    window.open(apiUrl(`/api/template?format=${format}&fields=${encodeURIComponent(keys.join(','))}`), '_blank');
  };
  $('#tplXlsx').onclick = () => downloadTemplate('xlsx');
  $('#tplCsv').onclick = () => downloadTemplate('csv');

  const drop = $('#drop');
  const fileInput = $('#fileInput');
  drop.onclick = () => fileInput.click();
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files.length) upload(e.dataTransfer.files[0]); };
  fileInput.onchange = () => { if (fileInput.files.length) upload(fileInput.files[0]); };

  async function upload(file) {
    const res = $('#importResult');
    res.innerHTML = `<div class="flex"><span class="spinner"></span> Importing "${esc(file.name)}"… (online lookups can take a while)</div>`;
    try {
      const qs = new URLSearchParams({
        filename: file.name,
        metadata: $('#impMeta').checked ? '1' : '0',
        defaultType: $('#impType').value,
        defaultLanguage: $('#impLang').value,
      });
      const r = await api(`/api/import?${qs}`, { method: 'POST', body: file, headers: { 'X-Filename': file.name } });
      const f = r.failed || [];
      res.innerHTML = `
        <div class="summary-grid">
          <div class="summary-box"><div class="n">${r.createdWorks}</div><div class="l">works created (with metadata)</div></div>
          <div class="summary-box"><div class="n">${r.createdWithoutMetadata}</div><div class="l">created manually (no metadata found)</div></div>
          <div class="summary-box"><div class="n">${r.matchedExisting}</div><div class="l">matched existing works</div></div>
          <div class="summary-box"><div class="n">${r.addedItems}</div><div class="l">volumes/books added</div></div>
          <div class="summary-box" style="${f.length ? 'border-color:var(--red)' : ''}"><div class="n" style="${f.length ? 'color:var(--red)' : ''}">${f.length}</div><div class="l">rows not found</div></div>
        </div>
        ${f.length ? `
          <b>Not found / failed rows (${f.length}):</b>
          <div style="max-height:220px;overflow:auto" class="mt mb">
            <table class="failed-table">
              <tr><th>Row</th><th>Reason</th><th>Raw data</th></tr>
              ${f.slice(0, 100).map((r) => `<tr><td>${r._rowNumber ?? ''}</td><td>${esc(r._reason || '')}</td><td class="small">${esc(JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('_'))))) }</td></tr>`).join('')}
            </table>
          </div>
          <div class="flex">
            <button class="btn" onclick="dl('/api/import/failed?format=xlsx')"><span class="ms">download</span> Download not-found (.xlsx)</button>
            <button class="btn" onclick="dl('/api/import/failed?format=csv')"><span class="ms">download</span> Download not-found (.csv)</button>
          </div>` : '<div class="muted">All rows processed successfully! 🎉</div>'}
      `;
      await refresh();
    } catch (e) {
      res.innerHTML = `<div class="muted">Import failed: ${esc(e.message)}</div>`;
    }
  }
}

// ---------- alerts ----------
function renderAlerts() {
  const app = $('#app');
  const unread = S.alerts.filter((a) => !a.read);
  app.innerHTML = `
    <div class="page-title">
      <h1>Release alerts ${unread.length ? `<span class="badge-sm st-ongoing">${unread.length} new</span>` : ''}</h1>
      <div class="flex">
        <button class="btn btn-primary" id="btnCheck"><span class="ms">radar</span> Check for new volumes now</button>
        <button class="btn" id="btnReadAll"><span class="ms">mark_email_read</span> Mark all as read</button>
      </div>
    </div>
    <p class="muted small">
      Alerts come from <a href="https://blogbbm.com/category/lancamentos-da-semana/" target="_blank" rel="noopener">blogbbm.com weekly releases ↗</a>${S.settings.alerts?.includeJpReleases ? ' and from AniList volume counts (Japan)' : ''}.
      The portal checks automatically ${S.settings.alerts?.enabled ? `every day around ${esc(S.settings.alerts?.checkTime || '09:00')}` : '— automatic checks are OFF'}.${S.settings.smtp?.passSaved ? ` Email alerts are configured for ${esc(S.settings.smtp.to)}.` : ' Configure SMTP in Settings to also receive emails.'}
    </p>
    <div id="alertList"></div>`;
  renderAlertList();
  $('#btnCheck').onclick = async () => {
    const b = $('#btnCheck');
    b.disabled = true; b.innerHTML = '<span class="spinner"></span> Checking…';
    try {
      const r = await api('/api/alerts/check', { method: 'POST', body: {} });
      await refresh();
      renderAlertList();
      toast(r.created ? `${r.created} new alert(s)!` : 'No new volumes detected for your ongoing works.', r.created ? 'success' : 'info');
    } catch (e) { toast(e.message, 'error'); }
    b.disabled = false; b.textContent = '🔎 Check for new volumes now';
  };
  $('#btnReadAll').onclick = async () => {
    await api('/api/alerts/read-all', { method: 'POST' });
    await refresh(); renderAlertList();
  };
}

function renderAlertList() {
  const list = $('#alertList');
  const alerts = [...S.alerts].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  if (!alerts.length) {
    list.innerHTML = '<div class="empty"><span class="big ms filled">notifications</span>No alerts yet. Alerts appear when a new volume of a tracked ongoing work is released.</div>';
    return;
  }
  list.innerHTML = alerts.map((a) => `
    <div class="alert-item ${a.read ? '' : 'unread'}" data-id="${esc(a.id)}">
      <div class="body">
        <b>${esc(a.title || a.workTitle || '')}</b>
        <div class="msg">${esc(a.message || '')}</div>
        <div class="meta">
          <span>${a.kind === 'bbm' ? '🌐 blogbbm' : a.kind === 'anilist' ? '🇯🇵 AniList (JP)' : esc(a.kind || '')}</span>
          ${a.date ? `<span>📅 ${esc(a.date)}</span>` : ''}
          ${a.sourceUrl ? `<a href="${esc(a.sourceUrl)}" target="_blank" rel="noopener">source ↗</a>` : ''}
          ${a.workId ? `<a href="#/work/${esc(a.workId)}">open work →</a>` : ''}
        </div>
      </div>
      <button class="delete" data-del title="Dismiss">✕</button>
    </div>`).join('');
  $$('.alert-item', list).forEach((el) => {
    const id = el.dataset.id;
    el.onclick = async (e) => {
      if (e.target.closest('a') || e.target.closest('[data-del]')) return;
      const a = S.alerts.find((x) => x.id === id);
      if (!a.read) {
        a.read = true;
        await api(`/api/alerts/${id}/read`, { method: 'POST' }).catch(() => {});
        await refresh();
      }
    };
    $('[data-del]', el).onclick = async () => {
      await api(`/api/alerts/${id}`, { method: 'DELETE' });
      await refresh(); renderAlertList();
    };
  });
}

// ---------- settings ----------
function renderSettings() {
  const app = $('#app');
  const smtp = S.settings.smtp || {};
  const al = S.settings.alerts || {};
  const def = S.settings.defaults || {};
  app.innerHTML = `
    <div class="page-title"><h1>Settings</h1></div>
    <div class="settings-grid">
      <div class="panel">
        <h2>📧 Email alerts (SMTP)</h2>
        <p class="muted small">When new volumes are detected, the portal sends one email with the list. Works with Gmail (use an <a href="https://support.google.com/accounts/answer/185833" target="_blank" rel="noopener">app password</a>), Outlook, etc.</p>
        <div class="work-form">
          <label class="field">SMTP host<input id="sHost" value="${esc(smtp.host || '')}" placeholder="smtp.gmail.com"></label>
          <label class="field">Port<input id="sPort" type="number" value="${smtp.port || 587}"></label>
          <label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="sSecure" ${smtp.secure ? 'checked' : ''}> SSL/TLS (port 465)</label>
          <label class="field">User<input id="sUser" value="${esc(smtp.user || '')}" placeholder="you@gmail.com"></label>
          <label class="field">Password / app password<input id="sPass" type="password" placeholder="${smtp.passSaved ? '•••••• (saved — leave blank to keep)' : ''}"></label>
          <label class="field">From<input id="sFrom" value="${esc(smtp.from || '')}" placeholder="you@gmail.com"></label>
          <label class="field">Send to<input id="sTo" value="${esc(smtp.to || '')}" placeholder="you@gmail.com"></label>
          <div class="work-actions">
            <button class="btn btn-primary" id="btnSmtpSave">Save</button>
            <button class="btn" id="btnSmtpTest">Send test email</button>
            <span id="smtpStatus" class="muted small"></span>
          </div>
        </div>
      </div>

      <div class="panel">
        <h2><span class="ms" style="color:var(--violet)">lock</span> Login / access</h2>
        <p class="muted small">When enabled, anyone can <b>browse</b> the collection, but only signed-in users can edit, add or delete works. Sessions last 30 days.</p>
        <div class="work-form">
          <label class="small" style="display:flex;gap:7px;align-items:center"><input type="checkbox" id="aAuthEnabled" ${S.settings.auth?.enabled ? 'checked' : ''}> Require login to make changes</label>
          <label class="field">Password<input type="password" id="aAuthPass" placeholder="${S.settings.auth?.passwordSet ? '•••••• (saved — leave blank to keep)' : 'Choose a password'}"></label>
          <div class="work-actions">
            <button class="btn btn-primary" id="btnAuthSave"><span class="ms">save</span> Save</button>
            ${S.auth?.loggedIn ? `<button class="btn" id="btnSignOut"><span class="ms">logout</span> Sign out</button>` : ''}
          </div>
        </div>
      </div>

      <div class="panel">
        <h2><span class="ms" style="color:var(--violet)">notifications</span> Release checking</h2>
        <div class="work-form">
          <label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="aEnabled" ${al.enabled ? 'checked' : ''}> Automatic daily check</label>
          <label class="field">Check time<input id="aTime" type="time" value="${esc(al.checkTime || '09:00')}"></label>
          <label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="aOngoing" ${al.matchOngoingOnly ? 'checked' : ''}> Only works with publisher status "Ongoing"</label>
          <label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="aJp" ${al.includeJpReleases ? 'checked' : ''}> Include Japan releases (AniList volume counts)</label>
          <div class="work-actions"><button class="btn btn-primary" id="btnAlertSave">Save</button></div>
        </div>
        <h2 class="mt">🎛 Defaults for imports</h2>
        <div class="work-form">
          <label class="field">Default type
            <select id="dType">${Object.entries(TYPE_LABELS).map(([k, v]) => `<option value="${k}" ${def.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
          </label>
          <label class="field">Default language
            <select id="dLang">${Object.entries(LANGUAGE_LABELS).map(([k, v]) => `<option value="${k}" ${def.language === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
          </label>
          <div class="work-actions"><button class="btn btn-primary" id="btnDefaultsSave">Save</button></div>
        </div>
      </div>

      <div class="panel">
        <h2>💾 Data</h2>
        <p class="muted small">Everything is stored locally in <code>data/db.json</code>. Backups are kept in <code>data/backups/</code> (last 30 days).</p>
        <div class="flex">
          <a class="btn" href="${apiUrl('/api/backup')}" download><span class="ms">download</span> Download backup (.json)</a>
          <button class="btn" id="btnRestore">⬆ Restore from backup</button>
          <input type="file" id="restoreFile" accept=".json" hidden>
        </div>
        <p class="muted small mt">Restore replaces all works, items and alerts with the backup content.</p>
        <hr style="border-color:var(--border);margin:18px 0">
        <button class="btn btn-danger" id="btnWipe">🗑 Erase all data</button>
      </div>
    </div>`;

  const saveSmtp = async (test = false) => {
    const patch = {
      host: $('#sHost').value.trim(), port: parseInt($('#sPort').value, 10) || 587,
      secure: $('#sSecure').checked, user: $('#sUser').value.trim(),
      from: $('#sFrom').value.trim(), to: $('#sTo').value.trim(),
    };
    const pass = $('#sPass').value;
    if (pass) patch.pass = pass;
    const status = $('#smtpStatus');
    try {
      if (test) {
        status.textContent = 'Sending…';
        const r = await api('/api/smtp/test', { method: 'POST', body: { ...patch, pass: pass || undefined } });
        status.textContent = r.ok ? '✅ Test email sent!' : '❌ ' + r.error;
      } else {
        await api('/api/settings', { method: 'PUT', body: { smtp: patch } });
        status.textContent = '✅ Saved';
        await refresh();
      }
    } catch (e) { status.textContent = '❌ ' + e.message; }
  };
  $('#btnSmtpSave').onclick = () => saveSmtp(false);
  $('#btnSmtpTest').onclick = () => saveSmtp(true);
  $('#btnAuthSave').onclick = async () => {
    const enabled = $('#aAuthEnabled').checked;
    const pass = $('#aAuthPass').value;
    if (enabled && !pass && !S.settings.auth?.passwordSet) return toast('Set a password to enable login', 'error');
    await api('/api/settings', { method: 'PUT', body: { auth: { enabled, password: pass } } });
    toast('Access settings saved', 'success');
    await refresh();
    if (enabled && !S.auth.loggedIn) location.hash = '#/login';
    else renderSettings();
  };
  const btnOut = $('#btnSignOut');
  if (btnOut) btnOut.onclick = async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    localStorage.removeItem(TOKEN_KEY);
    await refresh();
    toast('Signed out — browsing only', 'info');
    location.hash = '#/';
  };
  $('#btnAlertSave').onclick = async () => {
    await api('/api/settings', { method: 'PUT', body: { alerts: {
      enabled: $('#aEnabled').checked, checkTime: $('#aTime').value || '09:00',
      matchOngoingOnly: $('#aOngoing').checked, includeJpReleases: $('#aJp').checked,
    } } });
    toast('Alert settings saved', 'success');
    await refresh();
  };
  $('#btnDefaultsSave').onclick = async () => {
    await api('/api/settings', { method: 'PUT', body: { defaults: { type: $('#dType').value, language: $('#dLang').value } } });
    toast('Defaults saved', 'success');
    await refresh();
  };
  $('#btnRestore').onclick = () => $('#restoreFile').click();
  $('#restoreFile').onchange = async () => {
    const f = $('#restoreFile').files[0];
    if (!f) return;
    if (!await confirmModal('Restore backup', `Replace all current data with "${f.name}"?`, { okLabel: 'Restore', danger: true })) return;
    try {
      const r = await api('/api/backup/restore', { method: 'POST', body: await f.text(), headers: { 'content-type': 'application/json' } });
      toast(`Restored: ${r.works} works, ${r.items} items`, 'success');
      await refresh(); location.hash = '#/';
    } catch (e) { toast(e.message, 'error'); }
  };
  $('#btnWipe').onclick = async () => {
    if (!await confirmModal('Erase ALL data', 'This deletes every work, volume and alert. Backups stay in data/backups/. Continue?', { okLabel: 'Erase everything', danger: true })) return;
    await api('/api/wipe', { method: 'POST' });
    toast('Data erased', 'success');
    await refresh(); location.hash = '#/';
  };
}

// ---------- batch table edit ----------
function tableFilteredWorks() {
  const q = norm(tableFilter.q);
  return S.works.filter((w) => {
    if (tableFilter.type && w.type !== tableFilter.type) return false;
    if (q) {
      const hay = norm([w.title, w.originalTitle, w.author, w.publisher, (w.tags || []).join(' ')].join(' '));
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort((a, b) => a.title.localeCompare(b.title, 'pt'));
}

function selectOpts(map, value) {
  return Object.entries(map).map(([k, v]) => `<option value="${k}" ${value === k ? 'selected' : ''}>${esc(v)}</option>`).join('');
}

function renderTable() {
  const app = $('#app');
  app.innerHTML = `
    <div class="page-title">
      <h1><span class="ms" style="color:var(--accent)">table_view</span> Batch edit</h1>
      <div class="flex">
        <button class="btn" id="expAll"><span class="ms">unfold_more</span> Expand all</button>
        <button class="btn" id="colAll"><span class="ms">unfold_less</span> Collapse all</button>
      </div>
    </div>
    <div class="table-toolbar">
      <input type="search" id="tq" placeholder="Filter by title, author, publisher, tags…" style="flex:1;max-width:340px" value="${esc(tableFilter.q)}">
      <select id="tType">
        <option value="">All types</option>
        ${Object.entries(TYPE_LABELS).map(([k, v]) => `<option value="${k}" ${tableFilter.type === k ? 'selected' : ''}>${v}</option>`).join('')}
      </select>
      <span class="muted small" id="tCount"></span>
    </div>
    <div id="batchBar"></div>
    <div class="table-wrap"><table class="batch">
      <thead><tr>
        <th style="width:34px"><input type="checkbox" id="selAll" title="Select all"></th>
        <th style="width:36px"></th>
        <th style="min-width:170px">Title</th>
        <th style="min-width:150px">Original title</th>
        <th style="min-width:130px">Author</th>
        <th style="min-width:110px">Publisher</th>
        <th style="min-width:100px">Type</th>
        <th style="min-width:80px">Lang</th>
        <th style="min-width:120px">My status</th>
        <th style="min-width:120px">Pub status</th>
        <th style="min-width:150px">Tags</th>
        <th style="min-width:90px">Owned</th>
        <th style="width:44px"></th>
      </tr></thead>
      <tbody id="tbody"></tbody>
    </table></div>`;

  const works = tableFilteredWorks();
  const tbody = $('#tbody');
  tbody.innerHTML = works.map((w) => tableRow(w)).join('') || `<tr><td colspan="13" class="muted" style="padding:30px;text-align:center">No works match.</td></tr>`;
  $('#tCount').textContent = `${works.length} works`;

  $('#tq').addEventListener('input', (e) => { tableFilter.q = e.target.value; renderTable(); });
  $('#tType').addEventListener('change', (e) => { tableFilter.type = e.target.value; renderTable(); });
  $('#expAll').onclick = () => { works.forEach((w) => tableExpanded.add(w.id)); renderTable(); };
  $('#colAll').onclick = () => { tableExpanded.clear(); renderTable(); };
  $('#selAll').addEventListener('change', (e) => {
    works.forEach((w) => (e.target.checked ? tableSelected.add(w.id) : tableSelected.delete(w.id)));
    renderBatchBar(works);
    $$('.rowSel').forEach((c) => { c.checked = e.target.checked; });
    $$('tr.work-row').forEach((tr) => tr.classList.toggle('selected', e.target.checked));
  });

  $$('tr.work-row', tbody).forEach((tr) => {
    const id = tr.dataset.id;
    tr.querySelector('.expand-btn').onclick = (e) => {
      e.stopPropagation();
      if (tableExpanded.has(id)) tableExpanded.delete(id); else tableExpanded.add(id);
      renderTable();
    };
    tr.querySelector('.rowSel').onchange = (e) => {
      if (e.target.checked) tableSelected.add(id); else tableSelected.delete(id);
      tr.classList.toggle('selected', e.target.checked);
      renderBatchBar(works);
    };
    tr.querySelector('[data-del]').onclick = async (e) => {
      e.stopPropagation();
      const w = S.works.find((x) => x.id === id);
      if (!await confirmModal('Delete work', `Delete "${w.title}" and all its volumes/books?`, { okLabel: 'Delete', danger: true })) return;
      await api(`/api/works/${id}`, { method: 'DELETE' });
      tableSelected.delete(id); tableExpanded.delete(id);
      toast('Deleted', 'success');
      await refresh(); renderTable();
    };
    // work-level inputs (commit on change)
    $$('input[data-f], select[data-f]', tr).forEach((inp) => {
      inp.addEventListener('change', async () => {
        const f = inp.dataset.f;
        let value = inp.value.trim();
        if (f === 'tags') value = value.split(',').map((t) => t.trim()).filter(Boolean);
        try {
          await api(`/api/works/${id}`, { method: 'PATCH', body: { [f]: value } });
          await refresh();
          toast('Saved', 'success');
        } catch (err) { toast(err.message, 'error'); }
      });
    });
  });

  // item-level bindings in expanded rows
  $$('tr.items-row', tbody).forEach((row) => {
    const workId = row.dataset.for;
    $$('input[data-if], select[data-if]', row).forEach((inp) => {
      inp.addEventListener('change', async () => {
        const iid = inp.dataset.iid;
        const f = inp.dataset.f;
        let value = inp.value.trim();
        if (f === 'quantity') value = parseInt(value, 10) || 0;
        if (f === 'owned') value = inp.checked;
        try {
          await api(`/api/items/${iid}`, { method: 'PATCH', body: { [f]: value } });
          await refresh(); renderTable();
        } catch (err) { toast(err.message, 'error'); }
      });
    });
    $$('[data-idel]', row).forEach((b) => b.onclick = async () => {
      if (!await confirmModal('Remove entry', 'Remove this volume/book entry?', { okLabel: 'Remove', danger: true })) return;
      await api(`/api/items/${b.dataset.idel}`, { method: 'DELETE' });
      await refresh(); renderTable();
    });
    const addBtn = $('[data-add-item]', row);
    if (addBtn) addBtn.onclick = async () => {
      const number = parseInt($('[data-new-num]', row).value, 10) || null;
      const title = $('[data-new-title]', row).value.trim();
      const isbn = $('[data-new-isbn]', row).value.trim();
      const edition = $('[data-new-edition]', row).value.trim();
      if (number == null && !title) return toast('Enter a volume number or a title', 'error');
      await api(`/api/works/${workId}/items`, { method: 'POST', body: { number, title, isbn, edition, owned: true } });
      toast('Added', 'success');
      await refresh(); renderTable();
    };
  });

  renderBatchBar(works);
}

function tableRow(w) {
  const its = itemsOf(w.id).slice().sort((a, b) => (a.number ?? 1e9) - (b.number ?? 1e9));
  const owned = its.filter((i) => i.owned).length;
  const expanded = tableExpanded.has(w.id);
  const selected = tableSelected.has(w.id);
  return `
  <tr class="work-row ${selected ? 'selected' : ''}" data-id="${esc(w.id)}">
    <td><input type="checkbox" class="rowSel" ${selected ? 'checked' : ''}></td>
    <td><button class="expand-btn" title="Show volumes/books"><span class="ms">chevron_right</span></button></td>
    <td class="cell-title"><input data-f="title" value="${esc(w.title)}" title="${esc(w.title)}"></td>
    <td><input data-f="originalTitle" value="${esc(w.originalTitle || '')}" placeholder="—"></td>
    <td><input data-f="author" value="${esc(w.author || '')}" placeholder="—"></td>
    <td><input data-f="publisher" value="${esc(w.publisher || '')}" placeholder="—"></td>
    <td><select data-f="type">${selectOpts(TYPE_LABELS, w.type)}</select></td>
    <td><select data-f="language">${selectOpts(LANGUAGE_LABELS, w.language)}</select></td>
    <td><select data-f="myStatus">${selectOpts(MYSTATUS_LABELS, w.myStatus)}</select></td>
    <td><select data-f="pubStatus">${selectOpts(PUBSTATUS_LABELS, w.pubStatus)}</select></td>
    <td><input data-f="tags" value="${esc((w.tags || []).join(', '))}" placeholder="—"></td>
    <td style="white-space:nowrap"><b>${owned}</b><span class="muted">/${its.length}</span>${its.some((i) => !i.owned) ? ` <span class="badge-sm missing">${its.length - owned} missing</span>` : ''}</td>
    <td><button class="btn btn-small btn-danger" data-del title="Delete work"><span class="ms">delete</span></button></td>
  </tr>
  <tr class="items-row ${expanded ? '' : 'hidden'}" data-for="${esc(w.id)}">
    <td colspan="13">
      <div class="flex mb"><b class="small">Volumes / Books</b>
        <span class="muted small">(${its.length} listed)</span>
        <span class="spacer" style="flex:1"></span>
        <a class="small" href="#/work/${esc(w.id)}">open full page <span class="ms" style="font-size:14px">open_in_new</span></a>
      </div>
      <table class="inner-table">
        <thead><tr>
          <th style="width:70px">#</th><th>Title</th><th style="width:150px">ISBN</th>
          <th style="width:150px">Edition</th>
          <th style="width:70px">Qty</th><th style="width:130px">Storage</th>
          <th style="width:80px">Owned</th><th style="width:40px"></th>
        </tr></thead>
        <tbody>
        ${its.map((i) => `
          <tr>
            <td><input data-if data-f="number" data-iid="${esc(i.id)}" type="number" min="1" value="${i.number ?? ''}" placeholder="—"></td>
            <td><input data-if data-f="title" data-iid="${esc(i.id)}" value="${esc(i.title || '')}" placeholder="—"></td>
            <td><input data-if data-f="isbn" data-iid="${esc(i.id)}" value="${esc(i.isbn || '')}" placeholder="—"></td>
            <td><input data-if data-f="edition" data-iid="${esc(i.id)}" value="${esc(i.edition || '')}" placeholder="—"></td>
            <td><input data-if data-f="quantity" data-iid="${esc(i.id)}" type="number" min="0" value="${i.quantity ?? 1}"></td>
            <td><input data-if data-f="storage" data-iid="${esc(i.id)}" value="${esc(i.storage || '')}" placeholder="—"></td>
            <td style="text-align:center"><input data-if data-f="owned" data-iid="${esc(i.id)}" type="checkbox" ${i.owned ? 'checked' : ''}></td>
            <td><button class="btn btn-small btn-danger" data-idel="${esc(i.id)}" title="Remove"><span class="ms" style="font-size:15px">close</span></button></td>
          </tr>`).join('')}
        <tr>
          <td><input data-new-num type="number" min="1" placeholder="№"></td>
          <td><input data-new-title placeholder="Book title (optional)"></td>
          <td><input data-new-isbn placeholder="ISBN (optional)"></td>
          <td><input data-new-edition placeholder="Edition (optional)"></td>
          <td colspan="4"><button class="btn btn-small btn-primary" data-add-item><span class="ms">add</span> Add</button></td>
        </tr>
        </tbody>
      </table>
    </td>
  </tr>`;
}

function renderBatchBar(works) {
  const bar = $('#batchBar');
  const n = tableSelected.size;
  if (!n) { bar.innerHTML = ''; return; }
  bar.innerHTML = `
    <span>${n} selected</span>
    <button class="btn btn-small" data-batch="edit"><span class="ms">edit</span> Edit fields…</button>
    <button class="btn btn-small" data-batch="completed"><span class="ms">task_alt</span> Mark completed</button>
    <button class="btn btn-small" data-batch="ongoing"><span class="ms">trending_up</span> Mark ongoing</button>
    <button class="btn btn-small btn-danger" data-batch="delete"><span class="ms">delete</span> Delete</button>
    <button class="btn btn-small" data-batch="clear">Clear selection</button>`;
  bar.querySelectorAll('[data-batch]').forEach((b) => b.onclick = async () => {
    const act = b.dataset.batch;
    const ids = [...tableSelected];
    if (act === 'clear') { tableSelected.clear(); renderTable(); return; }
    if (act === 'delete') {
      if (!await confirmModal('Delete works', `Delete ${n} works and all their volumes/books? This cannot be undone.`, { okLabel: `Delete ${n} works`, danger: true })) return;
      for (const id of ids) await api(`/api/works/${id}`, { method: 'DELETE' });
      tableSelected.clear();
      toast(`${n} works deleted`, 'success');
      await refresh(); renderTable();
      return;
    }
    if (act === 'completed' || act === 'ongoing') {
      const patch = act === 'completed' ? { myStatus: 'completed', pubStatus: 'completed' } : { myStatus: 'incomplete', pubStatus: 'ongoing' };
      for (const id of ids) await api(`/api/works/${id}`, { method: 'PATCH', body: patch });
      toast(`Updated ${n} works`, 'success');
      await refresh(); renderTable();
      return;
    }
    // edit fields modal
    const vals = await promptModal('Batch edit — leave a field empty to keep it', [
      { key: 'publisher', label: 'Publisher' },
      { key: 'type', label: `Type (${Object.keys(TYPE_LABELS).join('/')})` },
      { key: 'language', label: `Language (${Object.keys(LANGUAGE_LABELS).join('/')})` },
      { key: 'myStatus', label: `My status (${Object.keys(MYSTATUS_LABELS).join('/')})` },
      { key: 'pubStatus', label: `Publisher status (${Object.keys(PUBSTATUS_LABELS).join('/')})` },
      { key: 'tags', label: 'Tags (comma separated — replaces current)' },
    ], 'Apply');
    if (!vals) return;
    const patch = {};
    const typeAliases = { manga: 'manga', hq: 'hq', novel: 'novel', book: 'book', 'light novel': 'light-novel', lightnovel: 'light-novel', ln: 'light-novel', artbook: 'artbook' };
    if (vals.publisher) patch.publisher = vals.publisher;
    if (vals.type) patch.type = typeAliases[vals.type.toLowerCase()] || (Object.keys(TYPE_LABELS).includes(vals.type) ? vals.type : null) || undefined;
    if (vals.language && LANGUAGE_LABELS[vals.language]) patch.language = vals.language;
    if (vals.myStatus && MYSTATUS_LABELS[vals.myStatus]) patch.myStatus = vals.myStatus;
    if (vals.pubStatus && PUBSTATUS_LABELS[vals.pubStatus]) patch.pubStatus = vals.pubStatus;
    if (vals.tags) patch.tags = vals.tags.split(',').map((t) => t.trim()).filter(Boolean);
    if (!Object.keys(patch).length) return toast('Nothing to change', 'error');
    for (const id of ids) await api(`/api/works/${id}`, { method: 'PATCH', body: patch });
    toast(`Updated ${n} works`, 'success');
    await refresh(); renderTable();
  });
}

// ---------- overview ----------
function renderOverview() {
  const app = $('#app');
  const works = S.works;
  const items = S.items;
  const ownedItems = items.filter((i) => i.owned);
  const missingItems = items.filter((i) => !i.owned);
  const copies = ownedItems.reduce((s, i) => s + (i.quantity || 0), 0);

  const countBy = (list, key) => {
    const m = new Map();
    for (const x of list) m.set(x[key] || 'unknown', (m.get(x[key] || 'unknown') || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const types = countBy(works, 'type');
  const langs = countBy(works, 'language');
  const myStatuses = countBy(works, 'myStatus');
  const pubStatuses = countBy(works, 'pubStatus');
  const publishers = countBy(works, 'publisher').filter(([p]) => p && p !== 'unknown').slice(0, 8);

  const barRows = (entries, labels) => {
    const total = entries.reduce((s, [, c]) => s + c, 0) || 1;
    return entries.map(([k, c]) => `
      <div class="bar-row">
        <span class="name" title="${esc(k)}">${esc(labels ? (labels[k] || k) : k)}</span>
        <div class="bar"><div style="width:${Math.round((c / total) * 100)}%"></div></div>
        <span class="pct">${c} · ${Math.round((c / total) * 100)}%</span>
      </div>`).join('');
  };

  const completeness = works
    .map((w) => {
      const its = itemsOf(w.id);
      return { w, total: its.length, owned: its.filter((i) => i.owned).length };
    })
    .filter((x) => x.total > 0)
    .sort((a, b) => (a.owned / a.total) - (b.owned / b.total));

  app.innerHTML = `
    <div class="page-title"><h1><span class="ms" style="color:var(--accent)">monitoring</span> Overview</h1></div>
    <div class="stat-cards">
      <div class="stat-card"><div class="icon ms filled">library_books</div><div class="n">${works.length}</div><div class="l">Works</div></div>
      <div class="stat-card"><div class="icon ms filled">menu_book</div><div class="n">${items.length}</div><div class="l">Volumes / books listed</div></div>
      <div class="stat-card"><div class="icon ms filled">auto_stories</div><div class="n">${copies}</div><div class="l">Copies owned</div></div>
      <div class="stat-card"><div class="icon ms filled">inventory_2</div><div class="n">${ownedItems.length}<span class="muted" style="font-size:15px"> / ${items.length || 0}</span></div><div class="l">Entries owned</div></div>
      <div class="stat-card" style="${missingItems.length ? '' : 'opacity:.7'}"><div class="icon ms filled" style="background:var(--red-soft);color:var(--red)">shopping_cart</div><div class="n" style="color:${missingItems.length ? 'var(--red)' : 'var(--green)'}">${missingItems.length}</div><div class="l">Missing (to buy)</div></div>
      <div class="stat-card"><div class="icon ms filled" style="background:var(--green-soft);color:var(--green)">task_alt</div><div class="n">${myStatuses.find(([k]) => k === 'completed')?.[1] || 0}</div><div class="l">Completed works</div></div>
    </div>
    <div class="ov-grid">
      <div class="panel"><h2><span class="ms">category</span> By type</h2>${barRows(types, TYPE_LABELS) || '<div class="muted small">No data</div>'}</div>
      <div class="panel"><h2><span class="ms">translate</span> By language</h2>${barRows(langs, LANGUAGE_LABELS) || '<div class="muted small">No data</div>'}</div>
      <div class="panel"><h2><span class="ms">flag</span> My status</h2>${barRows(myStatuses, MYSTATUS_LABELS) || '<div class="muted small">No data</div>'}</div>
      <div class="panel"><h2><span class="ms">storefront</span> Publisher status</h2>${barRows(pubStatuses, PUBSTATUS_LABELS) || '<div class="muted small">No data</div>'}</div>
      <div class="panel"><h2><span class="ms">apartment</span> Top publishers</h2>${barRows(publishers) || '<div class="muted small">No data</div>'}</div>
      <div class="panel"><h2><span class="ms">percent</span> Collection completeness <span class="muted small">(most incomplete first)</span></h2>
        ${completeness.length ? completeness.map(({ w, total, owned }) => `
          <div class="completeness-row">
            <span class="name"><a href="#/work/${esc(w.id)}">${esc(w.title)}</a></span>
            <div class="bar"><div style="width:${Math.round((owned / total) * 100)}%"></div></div>
            <span class="pct">${owned}/${total}</span>
          </div>`).join('') : '<div class="muted small">No volumes listed yet.</div>'}
      </div>
    </div>`;
}

// ---------- boot ----------
init().catch((e) => {
  const t = document.createElement('div');
  t.className = 'toast error';
  t.textContent = 'Could not reach the portal server: ' + (e?.message || e);
  $('#toasts').appendChild(t);
});
