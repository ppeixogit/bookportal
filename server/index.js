// index.js — Manga Portal HTTP server.
import express from 'express';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as store from './store.js';
import * as apis from './apis.js';
import * as bbm from './bbm.js';
import * as exportsMod from './exports.js';
import * as importsMod from './imports.js';
import * as alerts from './alerts.js';
import * as enrich from './enrich.js';
import { normalizePublisher } from './util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8721;
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const app = express();
app.disable('x-powered-by');

// ---------- helpers --------------------------------------------------------

function maskSettings(s) {
  const out = JSON.parse(JSON.stringify(s));
  out.smtp.passSaved = !!s.smtp.pass;
  out.smtp.pass = '';
  out.auth = { enabled: !!s.auth?.enabled, passwordSet: !!s.auth?.passwordHash };
  return out;
}

// ---------- auth -----------------------------------------------------------

function hashPassword(pw, salt) {
  return crypto.scryptSync(String(pw), salt, 32).toString('hex');
}

function getAuthState(req) {
  const db = store.getDb();
  const auth = db.settings.auth || {};
  if (!auth.enabled) return { enabled: false, loggedIn: true };
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const now = Date.now();
  const sessions = (db.meta.sessions || []).filter((s) => s.exp > now);
  if (sessions.length !== (db.meta.sessions || []).length) {
    db.meta.sessions = sessions;
    store.save();
  }
  return { enabled: true, loggedIn: !!token && sessions.some((s) => s.token === token) };
}

function requireLogin(req, res, next) {
  const a = getAuthState(req);
  if (!a.loggedIn) return res.status(401).json({ error: 'Login required' });
  next();
}

function parseFilter(req) {
  try {
    return JSON.parse(String(req.query.f || '{}'));
  } catch {
    return {};
  }
}

function err(res, e, code = 500) {
  console.error('[api]', e?.message || e);
  res.status(code).json({ error: e?.message || String(e) });
}

// ---------- import upload (before json middleware) -------------------------

app.post(
  '/api/import',
  express.raw({ type: () => true, limit: '30mb' }),
  async (req, res) => {
    try {
      if (!req.body || !req.body.length) throw new Error('Empty file');
      const filename = String(req.query.filename || req.headers['x-filename'] || 'import.csv');
      const parsed = await importsMod.parseFile(req.body, filename);
      const opts = {
        useMetadata: req.query.metadata !== '0',
        defaultType: req.query.defaultType || undefined,
        defaultLanguage: req.query.defaultLanguage || undefined,
      };
      const summary = await importsMod.importRows(parsed.rows, opts);
      const last = importsMod.saveLastImport(summary);
      res.json({ ...summary, parsedColumns: parsed.columns, importId: last.id });
    } catch (e) {
      err(res, e, 400);
    }
  }
);

app.use(express.json({ limit: '5mb' }));

// write protection: when login is enabled, everything except GET and the
// read-only browsing calls requires a valid session token
app.use('/api', (req, res, next) => {
  if (req.method === 'GET') return next();
  // note: req.path is relative to the /api mount → "/bbm/list" etc.
  if (['/auth/login', '/auth/logout', '/bbm/list', '/bbm/title'].includes(req.path)) return next();
  return requireLogin(req, res, next);
});

app.post('/api/auth/login', (req, res) => {
  const db = store.getDb();
  const auth = db.settings.auth || {};
  if (!auth.enabled) return res.json({ ok: true, token: '', enabled: false });
  const password = String(req.body?.password || '');
  if (!password || hashPassword(password, auth.salt) !== auth.passwordHash) {
    return res.status(401).json({ error: 'Wrong password' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  db.meta.sessions = db.meta.sessions || [];
  db.meta.sessions.push({ token, exp: Date.now() + 30 * 24 * 3600 * 1000 });
  store.save();
  res.json({ ok: true, token });
});

app.post('/api/auth/logout', (req, res) => {
  const db = store.getDb();
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  db.meta.sessions = (db.meta.sessions || []).filter((s) => s.token !== token);
  store.save();
  res.json({ ok: true });
});

// ---------- state ----------------------------------------------------------

app.get('/api/state', (req, res) => {
  const db = store.getDb();
  const auth = getAuthState(req);
  res.json({
    works: db.works,
    items: db.items,
    alerts: db.alerts,
    settings: maskSettings(db.settings),
    auth,
    meta: db.meta,
    stats: {
      works: db.works.length,
      items: db.items.length,
      owned: db.items.filter((i) => i.owned).reduce((s, i) => s + (i.quantity || 0), 0),
      missing: db.items.filter((i) => !i.owned).length,
      unreadAlerts: db.alerts.filter((a) => !a.read).length,
    },
  });
});

// ---------- works ----------------------------------------------------------

app.post('/api/works', (req, res) => {
  try {
    const body = req.body || {};
    if (body.publisher) body.publisher = normalizePublisher(body.publisher);
    if (body.publisherOriginal) body.publisherOriginal = normalizePublisher(body.publisherOriginal);
    const w = store.createWork(body);
    res.json(w);
  } catch (e) { err(res, e); }
});

app.patch('/api/works/:id', (req, res) => {
  try {
    const body = req.body || {};
    if (typeof body.publisher === 'string' && body.publisher) body.publisher = normalizePublisher(body.publisher);
    if (typeof body.publisherOriginal === 'string' && body.publisherOriginal) body.publisherOriginal = normalizePublisher(body.publisherOriginal);
    // renaming a manga/HQ also renames its auto-titled volumes
    // ("Battle Royale Manga 1" → "Battle Royale Omnibus 1")
    const oldWork = store.getWork(req.params.id);
    if (oldWork && body.title && body.title !== oldWork.title && ['manga', 'hq', 'light-novel'].includes(oldWork.type)) {
      for (const it of store.getItems(req.params.id)) {
        if (it.number != null && it.title === `${oldWork.title} ${it.number}`) {
          store.updateItem(it.id, { title: `${body.title} ${it.number}` });
        }
      }
    }
    const w = store.updateWork(req.params.id, body);
    if (!w) return res.status(404).json({ error: 'Work not found' });
    store.applyAutoStatus(req.params.id);
    res.json(w);
  } catch (e) { err(res, e); }
});

app.delete('/api/works/:id', (req, res) => {
  store.deleteWork(req.params.id);
  res.json({ ok: true });
});

// metadata search endpoints
app.get('/api/search/anilist', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json([]);
    res.json(await apis.anilistSearch(q, String(req.query.type || 'MANGA'), 8));
  } catch (e) { err(res, e); }
});

// merged manga search: AniList + MangaUpdates (deduped by normalized title)
app.get('/api/search/manga', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json([]);
    const [al, mu] = await Promise.all([
      apis.anilistSearch(q, 'MANGA', 6).catch(() => []),
      apis.mangaUpdatesSearch(q, 5).catch(() => []),
    ]);
    const seen = new Set();
    const merged = [];
    for (const r of [...al, ...mu]) {
      const key = bbm.normalize(r.title);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(r);
    }
    res.json(merged);
  } catch (e) { err(res, e); }
});

app.get('/api/mangaupdates/:id', async (req, res) => {
  try {
    const media = await apis.mangaUpdatesGet(req.params.id);
    if (!media) return res.status(404).json({ error: 'MangaUpdates entry not found' });
    res.json(media);
  } catch (e) { err(res, e); }
});

// ---------- cross-source enrichment ----------------------------------------

app.post('/api/works/:id/enrich', async (req, res) => {
  try {
    const work = store.getWork(req.params.id);
    if (!work) return res.status(404).json({ error: 'Work not found' });
    const result = await enrich.enrichWork(work);
    res.json(result);
  } catch (e) { err(res, e); }
});

app.get('/api/works/:id/lookup', async (req, res) => {
  try {
    const work = store.getWork(req.params.id);
    if (!work) return res.status(404).json({ error: 'Work not found' });
    const candidates = await enrich.searchCandidates(work, String(req.query.q || ''));
    res.json(candidates);
  } catch (e) { err(res, e); }
});

app.post('/api/works/:id/enrich-apply', (req, res) => {
  try {
    const work = store.getWork(req.params.id);
    if (!work) return res.status(404).json({ error: 'Work not found' });
    const cand = req.body?.candidate || req.body || {};
    if (!cand.title) return res.status(400).json({ error: 'No candidate provided' });
    // the user explicitly chose this source → it may overwrite description,
    // publishers, volumes and links; empty fields are filled as well.
    const filled = enrich.applyCandidate(work, cand, { overwrite: true });
    res.json({ ok: true, filled, work: store.getWork(req.params.id) });
  } catch (e) { err(res, e); }
});

app.get('/api/search/google', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json([]);
    // ISBN-like input → full lookup chain (BrasilAPI first, then Open Library / Google Books)
    const digits = q.replace(/[^0-9Xx]/g, '');
    if (/^[0-9Xx]{10}$|^[0-9Xx]{13}$/.test(digits)) {
      const lu = await apis.lookupIsbn(digits);
      if (lu.ok) return res.json([{ ...lu, id: 'isbn:' + digits }]);
      return res.json([lu]); // { ok:false, error } shown by the UI
    }
    res.json(await apis.googleBooks(q, 8));
  } catch (e) { err(res, e); }
});

app.get('/api/lookup/isbn', async (req, res) => {
  try {
    res.json(await apis.lookupIsbn(String(req.query.isbn || '')));
  } catch (e) { err(res, e); }
});

// find a volume's ISBN on Amazon BR (experimental — may hit bot protection)
app.get('/api/lookup/isbn/amazon', async (req, res) => {
  try {
    const title = String(req.query.title || '').trim();
    const volume = parseInt(req.query.volume, 10) || 0;
    res.json(await apis.amazonIsbnLookup(title, volume));
  } catch (e) { err(res, e); }
});

// find a volume's ISBN: Brazilian bookstores first, Amazon as fallback
app.get('/api/lookup/isbn/find', async (req, res) => {
  try {
    const title = String(req.query.title || '').trim();
    const volume = parseInt(req.query.volume, 10) || 0;
    const br = await apis.brStoreIsbnLookup(title, volume);
    if (br.ok) return res.json(br);
    res.json(await apis.amazonIsbnLookup(title, volume));
  } catch (e) { err(res, e); }
});

app.get('/api/anilist/:id', async (req, res) => {
  try {
    const media = await apis.anilistGet(req.params.id);
    if (!media) return res.status(404).json({ error: 'AniList entry not found' });
    res.json(media);
  } catch (e) { err(res, e); }
});

app.post('/api/alerts/:id/read', (req, res) => {
  const a = store.getDb().alerts.find((x) => x.id === req.params.id);
  if (a) { a.read = true; store.save(); }
  res.json({ ok: true });
});

// ---------- items ----------------------------------------------------------

app.post('/api/works/:id/items', (req, res) => {
  try {
    const body = req.body || {};
    // no ISBN duplicates inside the same work: merge into the existing entry
    if (body.isbn) {
      const clean = String(body.isbn).replace(/[^0-9Xx]/g, '');
      if (clean) {
        const dup = store.getItems(req.params.id).find((i) => i.isbn && String(i.isbn).replace(/[^0-9Xx]/g, '') === clean);
        if (dup) {
          store.updateItem(dup.id, { owned: true, isbn: dup.isbn, title: dup.title || body.title || '' });
          store.applyAutoStatus(req.params.id);
          return res.json({ ...store.getItem(dup.id), merged: true });
        }
      }
    }
    const item = store.createItem(req.params.id, body);
    store.applyAutoStatus(req.params.id);
    res.json(item);
  } catch (e) { err(res, e); }
});

app.post('/api/works/:id/items/lookup-isbn', async (req, res) => {
  try {
    const { isbn, storage = '', quantity = 1 } = req.body || {};
    const lu = await apis.lookupIsbn(String(isbn || ''));
    if (!lu.ok) return res.json(lu);
    const work = store.getWork(req.params.id);
    if (!work) return res.status(404).json({ error: 'Work not found' });
    const exists = store.getItems().find((i) => i.isbn && String(i.isbn).replace(/[^0-9Xx]/g, '') === String(lu.isbn13 || isbn).replace(/[^0-9Xx]/g, ''));
    if (exists) {
      return res.json({ ok: false, error: `This ISBN is already registered on "${exists.title || `item ${exists.id}`}" (work "${store.getWork(exists.workId)?.title}").` });
    }
    const item = store.createItem(work.id, {
      title: lu.title || '',
      isbn: lu.isbn13 || isbn,
      quantity: Number(quantity) || 1,
      storage,
      owned: true,
      number: lu.seriesNumber ?? 1,
    });
    if (!work.author && lu.authors?.length) store.updateWork(work.id, { author: lu.authors.join(', ') });
    if (!work.publisher && lu.publisher) store.updateWork(work.id, { publisher: lu.publisher });
    if (!work.coverUrl && lu.coverUrl) store.updateWork(work.id, { coverUrl: lu.coverUrl });
    // complement from the other sources (AniList / MangaUpdates / BBM / books)
    const enrichment = await enrich.enrichWork(store.getWork(work.id)).catch(() => null);
    store.applyAutoStatus(work.id);
    res.json({ ok: true, item, lookup: lu, enrichment });
  } catch (e) { err(res, e); }
});

app.post('/api/works/:id/items/missing', (req, res) => {
  try {
    const { numbers = [], owned = false } = req.body || {};
    const existing = new Set(store.getItems(req.params.id).map((i) => i.number));
    const created = [];
    for (const n of numbers) {
      const num = parseInt(n, 10);
      if (!num || existing.has(num)) continue;
      existing.add(num);
      created.push(store.createItem(req.params.id, { number: num, owned: !!owned }));
    }
    store.applyAutoStatus(req.params.id);
    res.json({ created });
  } catch (e) { err(res, e); }
});

app.patch('/api/items/:id', (req, res) => {
  try {
    const item = store.updateItem(req.params.id, req.body || {});
    if (!item) return res.status(404).json({ error: 'Item not found' });
    store.applyAutoStatus(item.workId);
    res.json(item);
  } catch (e) { err(res, e); }
});

app.delete('/api/items/:id', (req, res) => {
  const item = store.getItem(req.params.id);
  store.deleteItem(req.params.id);
  if (item) store.applyAutoStatus(item.workId);
  res.json({ ok: true });
});

// ---------- blogbbm --------------------------------------------------------

app.post('/api/bbm/list', async (req, res) => {
  try {
    const force = req.body?.force === true;
    const list = await bbm.listTitles(force);
    res.json({ cached: !force, ...list });
  } catch (e) { err(res, e); }
});

app.post('/api/bbm/title', async (req, res) => {
  try {
    const slug = String(req.body?.slug || '').trim();
    if (!/^[a-z0-9-]+$/.test(slug)) return res.status(400).json({ error: 'Invalid slug' });
    res.json(await bbm.getTitle(slug, req.body?.force === true));
  } catch (e) { err(res, e); }
});

app.post('/api/bbm/import', async (req, res) => {
  try {
    const { slug, markOwned = false, includePlanned = true, editions: wantedEditions = [] } = req.body || {};
    const data = await bbm.getTitle(slug);
    const wanted = new Set((wantedEditions || []).map((e) => String(e)));
    // one collection per selected edition; no edition filter → all editions
    const selected = (data.editions || []).filter((ed) => !wanted.size || wanted.has(ed.label));
    const targets = selected.length
      ? selected
      : (data.editions.length ? data.editions : [null]); // null → legacy single-edition page
    const multi = targets.length > 1;

    const works = [];
    const allItems = [];
    for (const ed of targets) {
      const label = ed ? ed.label : '';
      const workSlug = ed ? `${slug}::${label}` : slug;
      const existingWork = store.getWorks().find((w) => w.bbmSlug === workSlug);
      if (existingWork) continue; // this edition already imported
      const vols = data.volumes.filter((v) => (ed ? v.edition === label : true));
      const work = store.createWork({
        title: multi ? `${data.title} — ${label}` : data.title,
        originalTitle: data.originalTitle || '',
        author: data.author || '',
        publisher: ed ? (ed.publisher || data.publisherBR || '') : (data.publisherBR || ''),
        publisherOriginal: data.publisherJP || '',
        type: 'manga',
        language: 'pt-BR',
        pubStatus: ed && /Fim\s*:/i.test(ed.details || '') ? 'completed' : (data.pubStatus || 'unknown'),
        demography: data.demography || '',
        coverUrl: data.coverUrl || '',
        description: data.description || '',
        bbmSlug: workSlug,
        bbmUrl: data.url,
        totalVolumesJP: data.totalVolumesJP,
        totalVolumesBR: ed ? (ed.volumes.length || null) : data.totalVolumesBR,
        tags: data.demography ? [data.demography] : [],
      });
      const items = [];
      const seen = new Set();
      for (const v of vols) {
        if (seen.has(v.number)) continue;
        const isPlanned = !v.releasedBR && v.plannedBR;
        if (!v.releasedBR && !(isPlanned && includePlanned)) continue;
        seen.add(v.number);
        items.push(store.createItem(work.id, {
          number: v.number,
          title: `${data.title} ${v.number}`,
          owned: v.releasedBR ? !!markOwned : false,
          releasedBR: v.releasedBR || '',
          plannedBR: isPlanned ? v.plannedBR : '',
          releasedJP: v.releasedJP || '',
          priceBR: v.priceBR || '',
          edition: label,
        }));
      }
      if (items.length) {
        const max = Math.max(...items.map((i) => i.number));
        store.updateWork(work.id, { totalVolumes: max, totalVolumesBR: max });
      }
      if (items.length === 1) store.updateWork(work.id, { pubStatus: 'completed' });
      store.applyAutoStatus(work.id);
      try {
        await enrich.enrichWork(store.getWork(work.id));
      } catch {}
      works.push(store.getWork(work.id));
      allItems.push(...items);
    }
    if (!works.length) {
      return res.json({ ok: false, error: `"${data.title}" is already in your collection.` });
    }
    res.json({
      ok: true,
      work: works[0],
      works,
      items: allItems,
      imported: allItems.length,
      volumesOnSite: data.volumes.length,
      editions: data.editions,
      multi,
    });
  } catch (e) { err(res, e); }
});

app.get('/api/bbm/weekly', async (req, res) => {
  try {
    const limit = Math.min(8, Math.max(1, parseInt(req.query.limit, 10) || 2));
    res.json(await bbm.getWeekly(limit));
  } catch (e) { err(res, e); }
});

// background: look up ISBNs for items that don't have one yet (BR bookstores)
async function fillMissingIsbns(workId) {
  const work = store.getWork(workId);
  if (!work || !['manga', 'hq', 'light-novel'].includes(work.type)) return 0;
  const items = store.getItems(workId).filter((i) => !i.isbn && i.number != null);
  let filled = 0;
  for (const it of items) {
    try {
      const r = await apis.brStoreIsbnLookup(work.title, it.number);
      if (r.ok && r.isbn13) {
        store.updateItem(it.id, { isbn: r.isbn13, title: it.title || `${work.title} ${it.number}` });
        filled++;
      }
    } catch {}
  }
  return filled;
}

app.post('/api/works/:id/fill-isbns', (req, res) => {
  const work = store.getWork(req.params.id);
  if (!work) return res.status(404).json({ error: 'Work not found' });
  const pending = store.getItems(req.params.id).filter((i) => !i.isbn && i.number != null).length;
  res.json({ started: true, pending });
  // run in the background; items get their ISBNs as the lookups complete
  fillMissingIsbns(req.params.id)
    .then((n) => console.log(`[isbn] filled ${n} ISBN(s) for "${work.title}"`))
    .catch((e) => console.warn('[isbn] fill failed:', e.message));
});

// ---------- alerts ---------------------------------------------------------

app.post('/api/alerts/check', async (req, res) => {
  try {
    const source = req.body?.source || 'both';
    const result = await alerts.checkReleases({ source });
    res.json(result);
  } catch (e) { err(res, e); }
});

app.post('/api/alerts/read-all', (req, res) => {
  store.getDb().alerts.forEach((a) => { a.read = true; });
  store.save();
  res.json({ ok: true });
});

app.delete('/api/alerts/:id', (req, res) => {
  const db = store.getDb();
  db.alerts = db.alerts.filter((a) => a.id !== req.params.id);
  store.save();
  res.json({ ok: true });
});

// ---------- export ---------------------------------------------------------

app.get('/api/export.xlsx', async (req, res) => {
  try {
    const db = store.getDb();
    const f = parseFilter(req);
    const works = exportsMod.matchesFilters(db.works, db.items, f);
    const buf = await exportsMod.toXlsx(works, db.items);
    res.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('content-disposition', `attachment; filename="manga-portal-${dateStamp()}.xlsx"`);
    res.send(buf);
  } catch (e) { err(res, e); }
});

app.get('/api/export.csv', (req, res) => {
  try {
    const db = store.getDb();
    const f = parseFilter(req);
    const works = exportsMod.matchesFilters(db.works, db.items, f);
    const csv = exportsMod.toCsv(works, db.items);
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="manga-portal-${dateStamp()}.csv"`);
    res.send('\uFEFF' + csv);
  } catch (e) { err(res, e); }
});

function dateStamp() {
  return new Date().toISOString().slice(0, 10);
}

// ---------- templates ------------------------------------------------------

app.get('/api/template', async (req, res) => {
  try {
    const fields = String(req.query.fields || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
    const buf = await importsMod.generateTemplate(fields.length ? fields : ['title', 'volume', 'isbn'], format);
    res.setHeader('content-type', format === 'xlsx'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="import-template.${format}"`);
    res.send(buf);
  } catch (e) { err(res, e); }
});

app.get('/api/import/failed', async (req, res) => {
  try {
    const last = importsMod.getLastImport();
    if (!last || !last.failed.length) return res.status(404).json({ error: 'No failed rows from the last import.' });
    const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
    if (format === 'csv') {
      const headers = Object.keys(last.failed[0]).filter((k) => !k.startsWith('_'));
      headers.push('Reason');
      const csv = headers.join(';') + '\n' + last.failed
        .map((r) => headers.map((h) => `"${String(h === 'Reason' ? (r._reason || '') : (r[h] ?? '')).replace(/"/g, '""')}"`).join(';'))
        .join('\n');
      res.setHeader('content-type', 'text/csv; charset=utf-8');
      res.setHeader('content-disposition', 'attachment; filename="import-not-found.csv"');
      return res.send('\uFEFF' + csv);
    }
    const buf = await importsMod.failedToXlsx(last.failed);
    res.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('content-disposition', 'attachment; filename="import-not-found.xlsx"');
    res.send(buf);
  } catch (e) { err(res, e); }
});

// ---------- settings / smtp / backup ---------------------------------------

app.get('/api/settings', (req, res) => res.json(maskSettings(store.getSettings())));

app.put('/api/settings', (req, res) => {
  try {
    const patch = req.body || {};
    if (patch.smtp && !patch.smtp.pass) delete patch.smtp.pass; // keep saved pass when blank
    if (patch.auth && typeof patch.auth === 'object') {
      const cur = store.getSettings().auth || {};
      if (patch.auth.password) {
        patch.auth.salt = patch.auth.salt || cur.salt || crypto.randomBytes(16).toString('hex');
        patch.auth.passwordHash = hashPassword(patch.auth.password, patch.auth.salt);
      }
      delete patch.auth.password;
      if (!patch.auth.passwordHash) patch.auth.passwordHash = cur.passwordHash;
      if (!patch.auth.salt) patch.auth.salt = cur.salt;
    }
    res.json(maskSettings(store.updateSettings(patch)));
  } catch (e) { err(res, e); }
});

app.post('/api/smtp/test', async (req, res) => {
  try {
    res.json(await alerts.testSmtp(req.body || {}));
  } catch (e) { err(res, e); }
});

app.get('/api/backup', (req, res) => {
  store.saveNow();
  res.setHeader('content-type', 'application/json');
  res.setHeader('content-disposition', `attachment; filename="manga-portal-backup-${dateStamp()}.json"`);
  res.send(JSON.stringify(store.getDb(), null, 2));
});

app.post(
  '/api/backup/restore',
  express.raw({ type: () => true, limit: '50mb' }),
  (req, res) => {
    try {
      // body may arrive as a parsed object (express.json ran first) or as a raw buffer
      const data = typeof req.body === 'string'
        ? JSON.parse(req.body)
        : (Buffer.isBuffer(req.body) ? JSON.parse(req.body.toString('utf8')) : req.body);
      if (!data || !Array.isArray(data.works) || !Array.isArray(data.items)) {
        return res.status(400).json({ error: 'Invalid backup file: missing works/items arrays.' });
      }
      const db = store.getDb();
      db.works = data.works;
      db.items = data.items;
      db.alerts = data.alerts || [];
      db.settings = { ...db.settings, ...(data.settings || {}) };
      db.meta = { ...db.meta, ...(data.meta || {}) };
      store.saveNow();
      res.json({ ok: true, works: db.works.length, items: db.items.length });
    } catch (e) { err(res, e, 400); }
  }
);

app.post('/api/wipe', (req, res) => {
  const db = store.getDb();
  db.works = [];
  db.items = [];
  db.alerts = [];
  store.saveNow();
  res.json({ ok: true });
});

// ---------- image proxy ----------------------------------------------------

app.get('/api/img', async (req, res) => {
  const url = String(req.query.url || '');
  if (!/^https?:\/\//.test(url)) return res.status(400).end();
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', referer: 'https://blogbbm.com/' },
    });
    clearTimeout(timer);
    if (!r.ok) return res.status(404).end();
    res.setHeader('content-type', r.headers.get('content-type') || 'image/jpeg');
    res.setHeader('cache-control', 'public, max-age=604800');
    res.send(Buffer.from(await r.arrayBuffer()));
  } catch {
    res.status(502).end();
  }
});

// ---------- static ---------------------------------------------------------

app.use(express.static(PUBLIC_DIR));
app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ error: 'Not found' });
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

process.on('SIGINT', () => { store.saveNow(); process.exit(0); });
process.on('SIGTERM', () => { store.saveNow(); process.exit(0); });

app.listen(PORT, () => {
  console.log('');
  console.log('  ┌──────────────────────────────────────────────┐');
  console.log('  │        📚  Manga & Books Portal  📚          │');
  console.log('  └──────────────────────────────────────────────┘');
  console.log(`  Open in your browser:  http://localhost:${PORT}`);
  console.log('');
  // one-time migration: normalize publisher names ("Panini Comics" → "Panini")
  const db = store.getDb();
  if (!db.meta.publisherNormalized) {
    for (const w of db.works) {
      if (w.publisher) w.publisher = normalizePublisher(w.publisher);
      if (w.publisherOriginal) w.publisherOriginal = normalizePublisher(w.publisherOriginal);
    }
    store.setMeta({ publisherNormalized: true });
    store.saveNow();
    console.log('[migrate] publisher names normalized.');
  }
  // one-time migration: generic per-language volume count
  if (!db.meta.volumesMigrated) {
    for (const w of db.works) {
      if (w.totalVolumes == null) {
        w.totalVolumes = w.language === 'pt-BR' ? (w.totalVolumesBR ?? w.totalVolumesJP) : (w.totalVolumesJP ?? null);
      }
    }
    store.setMeta({ volumesMigrated: true });
    store.saveNow();
    console.log('[migrate] totalVolumes derived from BR/JP counts.');
  }
  alerts.startScheduler();
});
