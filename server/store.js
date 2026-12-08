// store.js — JSON file persistence (data/db.json) with atomic writes and debounce.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
// DATA_DIR lets hosts (e.g. Cloud Run) mount a persistent volume for the data
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

const DEFAULT_SETTINGS = {
  smtp: { host: '', port: 587, secure: false, user: '', pass: '', from: '', to: '' },
  alerts: { enabled: true, checkTime: '09:00', matchOngoingOnly: true, includeJpReleases: true },
  defaults: { type: 'manga', language: 'pt-BR' },
  auth: { enabled: false, passwordHash: '', salt: '' },
  lastImport: null,
};

const EMPTY_DB = {
  version: 1,
  works: [],
  items: [],
  alerts: [],
  settings: structuredClone(DEFAULT_SETTINGS),
  meta: { lastAlertCheck: null, lastBbmCrawl: null },
};

let db = null;
let saveTimer = null;
let dirty = false;

export function uid(prefix = 'w') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function load() {
  if (db) return db;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
      db = {
        ...structuredClone(EMPTY_DB),
        ...raw,
        settings: { ...structuredClone(DEFAULT_SETTINGS), ...(raw.settings || {}) },
        meta: { ...structuredClone(EMPTY_DB.meta), ...(raw.meta || {}) },
      };
      if (!Array.isArray(db.works)) db.works = [];
      if (!Array.isArray(db.items)) db.items = [];
      if (!Array.isArray(db.alerts)) db.alerts = [];
      return db;
    } catch (e) {
      console.error('[store] Failed to read db.json, starting backup and fresh:', e.message);
      try { fs.copyFileSync(DB_PATH, path.join(BACKUP_DIR, `corrupt-${Date.now()}.json`)); } catch {}
    }
  }
  db = structuredClone(EMPTY_DB);
  return db;
}

export function getDb() {
  return load();
}

export function save() {
  dirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (!dirty) return;
    dirty = false;
    flush();
  }, 250);
}

export function flush() {
  if (!db) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DB_PATH);
  backupRotate();
}

function backupRotate() {
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 10);
    const daily = path.join(BACKUP_DIR, `db-${stamp}.json`);
    if (!fs.existsSync(daily)) fs.copyFileSync(DB_PATH, daily);
    const all = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith('db-') && f.endsWith('.json')).sort();
    while (all.length > 30) {
      const old = all.shift();
      try { fs.unlinkSync(path.join(BACKUP_DIR, old)); } catch {}
    }
  } catch {}
}

export function saveNow() {
  dirty = true;
  flush();
}

// ---- CRUD helpers ---------------------------------------------------------

export function getWorks() {
  return getDb().works;
}

export function getWork(id) {
  return getDb().works.find((w) => w.id === id) || null;
}

export function getItems(workId = null) {
  const all = getDb().items;
  return workId ? all.filter((i) => i.workId === workId) : all;
}

export function getItem(id) {
  return getDb().items.find((i) => i.id === id) || null;
}

export function createWork(fields) {
  const now = new Date().toISOString();
  const work = {
    id: uid('w'),
    title: '',
    originalTitle: '',
    altTitles: [],
    author: '',
    publisher: '',
    publisherOriginal: '',
    type: 'manga',
    language: 'pt-BR',
    myStatus: 'incomplete',
    pubStatus: 'unknown',
    demography: '',
    tags: [],
    coverUrl: '',
    description: '',
    bbmSlug: '',
    bbmUrl: '',
    anilistId: null,
    totalVolumesJP: null,
    totalVolumesBR: null,
    isCollection: false,
    notes: '',
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
  getDb().works.push(work);
  save();
  return work;
}

export function updateWork(id, fields) {
  const work = getWork(id);
  if (!work) return null;
  const allowed = new Set([
    'title', 'originalTitle', 'altTitles', 'author', 'publisher', 'publisherOriginal',
    'type', 'language', 'myStatus', 'pubStatus', 'demography', 'tags', 'coverUrl',
    'description', 'bbmSlug', 'bbmUrl', 'anilistId', 'mangaUpdatesId', 'totalVolumes', 'totalVolumesJP', 'totalVolumesBR',
    'isCollection', 'notes',
  ]);
  for (const [k, v] of Object.entries(fields)) {
    if (allowed.has(k) && v !== undefined) work[k] = v;
  }
  work.updatedAt = new Date().toISOString();
  save();
  return work;
}

export function deleteWork(id) {
  const d = getDb();
  d.works = d.works.filter((w) => w.id !== id);
  d.items = d.items.filter((i) => i.workId !== id);
  d.alerts = d.alerts.filter((a) => a.workId !== id);
  save();
  return true;
}

export function createItem(workId, fields) {
  const now = new Date().toISOString();
  const item = {
    id: uid('i'),
    workId,
    number: null,
    title: '',
    isbn: '',
    quantity: 1,
    storage: '',
    owned: true,
    releasedBR: '',
    releasedJP: '',
    priceBR: '',
    notes: '',
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
  getDb().items.push(item);
  const w = getWork(workId);
  if (w) w.updatedAt = now;
  save();
  return item;
}

export function updateItem(id, fields) {
  const item = getItem(id);
  if (!item) return null;
  const allowed = new Set([
    'number', 'title', 'isbn', 'quantity', 'storage', 'owned', 'releasedBR',
    'releasedJP', 'priceBR', 'notes', 'workId', 'edition',
  ]);
  for (const [k, v] of Object.entries(fields)) {
    if (allowed.has(k) && v !== undefined) item[k] = v;
  }
  item.updatedAt = new Date().toISOString();
  save();
  return item;
}

export function deleteItem(id) {
  getDb().items = getDb().items.filter((i) => i.id !== id);
  save();
  return true;
}

export function addAlert(fields) {
  const alert = {
    id: uid('a'),
    read: false,
    createdAt: new Date().toISOString(),
    ...fields,
  };
  getDb().alerts.push(alert);
  save();
  return alert;
}

export function updateSettings(patch) {
  const s = getDb().settings;
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'smtp' && v && typeof v === 'object') {
      // never persist empty-overwrite of pass unless provided non-empty
      s.smtp = { ...s.smtp, ...v };
      if (!s.smtp.pass) s.smtp.pass = '';
    } else if (k === 'alerts' && v && typeof v === 'object') {
      s.alerts = { ...s.alerts, ...v };
    } else if (k === 'defaults' && v && typeof v === 'object') {
      s.defaults = { ...s.defaults, ...v };
    } else if (k === 'auth' && v && typeof v === 'object') {
      s.auth = { ...s.auth, ...v };
    } else {
      s[k] = v;
    }
  }
  save();
  return s;
}

export function setMeta(patch) {
  Object.assign(getDb().meta, patch);
  save();
}

// Automatic status rules:
// - single-volume works are always "completed" as a publication
// - owning every volume of a completed publication marks the work completed
export function applyAutoStatus(workId) {
  const w = getWork(workId);
  if (!w || w.myStatus === 'dropped') return null;
  const items = getItems(workId);
  const total = w.totalVolumes != null
    ? w.totalVolumes
    : (w.language === 'pt-BR' ? (w.totalVolumesBR ?? w.totalVolumesJP) : w.totalVolumesJP);
  const single = total != null && total <= 1;
  const patch = {};
  if (single && w.pubStatus === 'unknown') patch.pubStatus = 'completed';
  const allOwned = total != null && items.length > 0 && items.length >= total && items.every((i) => i.owned);
  if (allOwned && (single || w.pubStatus === 'completed')) patch.myStatus = 'completed';
  if (Object.keys(patch).length) updateWork(workId, patch);
  return Object.keys(patch);
}

export function getSettings() {
  return getDb().settings;
}

export function getMeta() {
  return getDb().meta;
}
