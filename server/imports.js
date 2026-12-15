// imports.js — template generation, file parsing (CSV/XLSX), batch import engine.
import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { lookupIsbn, anilistSearch, googleBooks, mangaUpdatesSearch, goodreadsSearch } from './apis.js';
import { normalize } from './bbm.js';
import { normalizePublisher, langFromCode } from './util.js';
import * as store from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LAST_IMPORT_FILE = path.join(__dirname, '..', 'data', 'last-import.json');

export const IMPORT_FIELDS = [
  { key: 'title', label: 'Title', aliases: ['title', 'título', 'titulo', 'obra', 'work', 'name', 'nome'] },
  { key: 'series', label: 'Series / Collection', aliases: ['series', 'série', 'serie', 'collection', 'coleção', 'colecao', 'saga', 'series/collection', 'series / collection'] },
  { key: 'volume', label: 'Volume / #', aliases: ['volume', 'vol', 'vol.', 'numero', 'número', 'nº', 'n°', 'no', 'no.', '#', 'book', 'livro'] },
  { key: 'isbn', label: 'ISBN', aliases: ['isbn', 'isbn13', 'isbn-13', 'isbn 13', 'ean', 'ean13', 'barcode', 'código de barras', 'codigo de barras'] },
  { key: 'author', label: 'Author', aliases: ['author', 'autor', 'autores', 'authors', 'writer', 'roteirista'] },
  { key: 'publisher', label: 'Publisher', aliases: ['publisher', 'editora', 'publishers', 'editor'] },
  { key: 'type', label: 'Type', aliases: ['type', 'tipo', 'format', 'formato'] },
  { key: 'language', label: 'Language', aliases: ['language', 'idioma', 'lingua', 'língua', 'lang'] },
  { key: 'myStatus', label: 'My Status', aliases: ['my status', 'mystatus', 'my_status', 'meu status', 'meustatus', 'status', 'reading status', 'readingstatus'] },
  { key: 'pubStatus', label: 'Publisher Status', aliases: ['publisher status', 'pubstatus', 'pub_status', 'publisherstatus', 'status do publisher', 'status da editora', 'editora status'] },
  { key: 'tags', label: 'Tags', aliases: ['tags', 'tag', 'gêneros', 'generos', 'genres', 'generos/etiquetas', 'etiquetas'] },
  { key: 'storage', label: 'Storage / Location', aliases: ['storage', 'location', 'local', 'localização', 'localizacao', 'caixa', 'box', 'wardrobe', 'armário', 'armario', 'shelf', 'estante', 'prateleira'] },
  { key: 'quantity', label: 'Quantity', aliases: ['quantity', 'qty', 'quantidade', 'quant', 'copies', 'cópias', 'copias', 'count'] },
];

const VALID_TYPES = new Set(['manga', 'hq', 'novel', 'book', 'light-novel', 'artbook', 'other']);
const VALID_LANGS = new Set(['pt-BR', 'pt-PT', 'es', 'en', 'ja', 'fr', 'de', 'other']);
const VALID_MYSTATUS = new Set(['incomplete', 'completed', 'dropped', 'planned']);
const VALID_PUBSTATUS = new Set(['ongoing', 'completed', 'hiatus', 'dropped', 'unknown']);

const TYPE_ALIASES = {
  manga: ['manga', 'mangá', 'manga brasileiro'],
  hq: ['hq', 'comic', 'comics', 'gibi', 'quadrinho', 'graphic novel'],
  novel: ['novel', 'romance', 'novela'],
  book: ['book', 'livro'],
  'light-novel': ['light novel', 'lightnovel', 'ln'],
  artbook: ['artbook', 'art book', 'livro de arte'],
  other: ['other', 'outro', 'outros'],
};
const LANG_ALIASES = {
  'pt-BR': ['pt-br', 'português', 'portugues', 'português (br)', 'portugues (br)', 'ptbr', 'br', 'portuguese', 'portuguese (br)', 'portuguese-br'],
  'pt-PT': ['pt-pt', 'português (pt)', 'portugues (pt)', 'ptpt', 'portuguese (pt)'],
  es: ['es', 'spanish', 'espanhol'],
  en: ['en', 'english', 'inglês', 'ingles'],
  ja: ['ja', 'japanese', 'japonês', 'japones'],
  fr: ['fr', 'french', 'francês', 'frances'],
  de: ['de', 'german', 'alemão', 'alemao'],
  other: ['other', 'outro', 'outra', 'outros'],
};
const STATUS_ALIASES = {
  myStatus: {
    incomplete: ['incomplete', 'incompleto', 'incompleta', 'lendo', 'reading', 'in progress', 'em andamento', 'ongoing'],
    completed: ['completed', 'complete', 'completo', 'completa', 'finished', 'finalizado', 'lido'],
    dropped: ['dropped', 'abandonado', 'abandonada', 'parei'],
    planned: ['planned', 'planejado', 'planejado (quero ler)', 'quero ler', 'wishlist', 'to read', 'para ler', 'plan'],
  },
  pubStatus: {
    ongoing: ['ongoing', 'em publicação', 'em publicacao', 'em andamento', 'publishing', 'releasing', 'in publication'],
    completed: ['completed', 'complete', 'completo', 'completa', 'finished', 'finalizado', 'finalizada', 'concluído', 'concluido'],
    hiatus: ['hiatus', 'hiato', 'pausado', 'pausada', 'on hiatus'],
    dropped: ['dropped', 'cancelado', 'cancelada', 'cancelled', 'canceled'],
    unknown: ['unknown', 'desconhecido', 'n/a', 'na', '—', '-'],
  },
};

function normKey(s) {
  return normalize(s).replace(/\s+/g, '');
}

function aliasToKey(header) {
  const h = normKey(header);
  for (const f of IMPORT_FIELDS) {
    if (f.key === h || f.aliases.some((a) => normKey(a) === h)) return f.key;
  }
  // loose containment (e.g. "volume number")
  for (const f of IMPORT_FIELDS) {
    if (f.aliases.some((a) => h.includes(normKey(a)))) return f.key;
  }
  return null;
}

// ---------- Templates ------------------------------------------------------

export async function generateTemplate(fieldKeys, format = 'xlsx') {
  const fields = IMPORT_FIELDS.filter((f) => fieldKeys.includes(f.key));
  const headers = fields.map((f) => f.label);
  const examples = [
    {
      title: 'Medalist',
      series: '',
      volume: '6',
      isbn: '978-65-0000-000-0',
      author: 'Tsurumaikada',
      publisher: 'JBC',
      type: 'manga',
      language: 'pt-BR',
      myStatus: 'incomplete',
      pubStatus: 'ongoing',
      tags: 'Sports, Seinen',
      storage: 'Box 2',
      quantity: '1',
    },
    {
      title: 'Catching Fire',
      series: 'The Hunger Games',
      volume: '2',
      isbn: '978-0-00-000000-0',
      author: 'Suzanne Collins',
      publisher: 'Scholastic',
      type: 'book',
      language: 'en',
      myStatus: 'completed',
      pubStatus: 'completed',
      tags: 'Dystopia, Young Adult',
      storage: 'Wardrobe',
      quantity: '1',
    },
  ];
  const rows = [headers, ...examples.map((ex) => fields.map((f) => ex[f.key] ?? ''))];
  if (format === 'xlsx') {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Import');
    ws.addRow(headers);
    examples.forEach((ex) => ws.addRow(fields.map((f) => ex[f.key] ?? '')));
    ws.getRow(1).font = { bold: true };
    ws.columns = headers.map((h, i) => ({ width: Math.max(14, h.length + 4) }));
    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf);
  }
  return Buffer.from('\uFEFF' + Papa.unparse(rows), 'utf8');
}

// ---------- File parsing ---------------------------------------------------

export async function parseFile(buffer, filename) {
  const ext = path.extname(filename || '').toLowerCase();
  let rawRows = [];
  if (ext === '.xlsx' || ext === '.xlsm') {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.worksheets[0];
    const rows = [];
    ws.eachRow((row, n) => {
      rows.push(row.values.slice(1).map((v) => (v == null ? '' : String(v))));
    });
    rawRows = rows;
  } else {
    // csv / tsv / txt
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    const delimGuess = text.split('\n')[0]?.split('\t').length > 1 ? '\t' : /;/.test(text.split('\n')[0]) ? ';' : ',';
    const parsed = Papa.parse(text, { header: false, skipEmptyLines: 'greedy', delimiter: delimGuess });
    rawRows = parsed.data.map((r) => r.map((c) => String(c ?? '')));
  }
  if (!rawRows.length) throw new Error('File is empty');
  const headers = rawRows[0].map((h) => String(h).trim());
  const colMap = headers.map(aliasToKey);
  if (!colMap.some(Boolean)) {
    throw new Error('No recognized columns. Expected at least one of: ' + IMPORT_FIELDS.map((f) => f.label).join(', '));
  }
  const rows = [];
  for (let i = 1; i < rawRows.length; i++) {
    const row = { _rowNumber: i + 1 };
    let hasAny = false;
    headers.forEach((h, c) => {
      const key = colMap[c];
      if (!key) return;
      const v = (rawRows[i][c] ?? '').trim();
      if (v) hasAny = true;
      row[key] = v;
    });
    if (hasAny) rows.push(row);
  }
  return { rows, columns: headers.filter((h, i) => colMap[i]) };
}

// ---------- Value normalization -------------------------------------------

function parseType(v, fallback) {
  const s = String(v || '').toLowerCase().trim();
  if (!s) return fallback;
  for (const [type, aliases] of Object.entries(TYPE_ALIASES)) {
    if (aliases.includes(s)) return type;
  }
  return VALID_TYPES.has(s) ? s : fallback;
}

function parseLang(v, fallback) {
  const s = String(v || '').toLowerCase().trim();
  if (!s) return fallback;
  for (const [lang, aliases] of Object.entries(LANG_ALIASES)) {
    if (aliases.includes(s)) return lang;
  }
  return VALID_LANGS.has(s) ? s : fallback;
}

function parseStatus(kind, v) {
  const s = String(v || '').toLowerCase().trim();
  if (!s) return null;
  for (const [st, aliases] of Object.entries(STATUS_ALIASES[kind])) {
    if (aliases.includes(s)) return st;
  }
  const valid = kind === 'myStatus' ? VALID_MYSTATUS : VALID_PUBSTATUS;
  return valid.has(s) ? s : null;
}

function parseTags(v) {
  return String(v || '')
    .split(/[,;|/]/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 20);
}

function parseNumber(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const m = s.match(/(\d{1,4})/);
  return m ? parseInt(m[1], 10) : null;
}

// ---------- Matching helpers -----------------------------------------------

function findWorkByTitle(works, title) {
  const n = normalize(title);
  if (!n) return null;
  for (const w of works) {
    const candidates = [w.title, w.originalTitle, ...(w.altTitles || [])];
    for (const c of candidates) {
      const cn = normalize(c);
      if (!cn) continue;
      if (cn === n) return w; // exact match always (even 1-letter titles like "X")
      if (cn.length >= 4 && n.length >= 4 && (cn.includes(n) || n.includes(cn))) return w;
    }
  }
  return null;
}

function findWorkByIsbn(works, items, isbn) {
  const clean = String(isbn).replace(/[^0-9Xx]/g, '');
  const it = items.find((i) => i.isbn && String(i.isbn).replace(/[^0-9Xx]/g, '') === clean);
  return it ? works.find((w) => w.id === it.workId) : null;
}

function findItemByNumber(items, workId, number) {
  if (number == null) return null;
  return items.find((i) => i.workId === workId && i.number === number) || null;
}

function findItemByIsbn(items, workId, isbn) {
  const clean = String(isbn || '').replace(/[^0-9Xx]/g, '');
  if (!clean) return null;
  return items.find((i) => i.workId === workId && String(i.isbn || '').replace(/[^0-9Xx]/g, '') === clean) || null;
}

function pickAnilist(results, title) {
  if (!results.length) return null;
  const n = normalize(title);
  const exact = results.find((r) => normalize(r.title) === n || normalize(r.titleEnglish) === n);
  if (exact) return exact;
  const contains = results.find((r) => n.includes(normalize(r.title)) || normalize(r.title).includes(n));
  return contains || results[0];
}

const ANILIST_TYPE = {
  MANGA: 'manga', ONE_SHOT: 'manga', NOVEL: 'novel', LIGHT_NOVEL: 'novel',
  ARTBOOK: 'artbook', DOUJINSHI: 'manga', MANHWA: 'manga', MANHUA: 'manga', OEL: 'hq',
};
const ANILIST_STATUS = {
  RELEASING: 'ongoing', FINISHED: 'completed', HIATUS: 'hiatus',
  CANCELLED: 'dropped', NOT_YET_RELEASED: 'ongoing',
};

// ---------- Import engine --------------------------------------------------

export async function importRows(rows, opts = {}) {
  const db = store.getDb();
  const summary = {
    createdWorks: 0, addedItems: 0, updatedItems: 0,
    createdWithoutMetadata: 0, matchedExisting: 0, failed: [],
  };
  const defaults = db.settings.defaults || { type: 'manga', language: 'pt-BR' };
  const defaultType = opts.defaultType || defaults.type;
  const defaultLang = opts.defaultLanguage || defaults.language;
  const useMetadata = opts.useMetadata !== false;

  for (const row of rows) {
    try {
      const title = String(row.title || '').trim();
      const series = String(row.series || '').trim();
      const volume = parseNumber(row.volume);
      const isbn = String(row.isbn || '').replace(/[^0-9Xx]/g, '');
      const storage = String(row.storage || '').trim();
      const quantity = parseNumber(row.quantity) || 1;
      const type = parseType(row.type, defaultType);
      const language = parseLang(row.language, defaultLang);
      const myStatus = parseStatus('myStatus', row.myStatus);
      const pubStatus = parseStatus('pubStatus', row.pubStatus);
      const tags = parseTags(row.tags);

      if (!title && !isbn && !series) {
        summary.failed.push({ ...row, _reason: 'Row has no Title, ISBN or Series' });
        continue;
      }

      const countWork = (created) => {
        if (created) summary.createdWorks++;
        else summary.matchedExisting++;
      };
      const countItem = (res) => {
        if (res.updated) summary.updatedItems++;
        else summary.addedItems++;
      };

      // 1. ISBN present → authoritative lookup
      if (isbn) {
        const lu = await lookupIsbn(isbn);
        if (!lu.ok) {
          // ISBN unknown: still create manually from the row if a title exists
          if (title || series) {
            const { work, created } = await upsertManualWork({ title: series || title, author: row.author, publisher: row.publisher, type, language, myStatus, pubStatus, tags, isCollection: !!series, note: lu.error });
            if (created) summary.createdWithoutMetadata++;
            else summary.matchedExisting++;
            countItem(addOrUpdateItem(work, { title, number: volume ?? 1, isbn, storage, quantity }));
          } else {
            summary.failed.push({ ...row, _reason: lu.error });
          }
          continue;
        }
        const existingByIsbn = findWorkByIsbn(db.works, db.items, lu.isbn13 || isbn);
        // the row's Title acts as the series/collection name when it differs
        // from the lookup's full title ("Fall in love like a comic" vs
        // "Fall in love like a comic, Vol. 1")
        const rowSeries = title && normalize(title) !== normalize(lu.title) ? title : '';
        const seriesName = series || rowSeries || lu.seriesName;
        let work;
        let created = false;
        if (existingByIsbn) {
          work = existingByIsbn;
        } else if (seriesName) {
          work = findWorkByTitle(db.works, seriesName);
          if (!work) {
            work = store.createWork({
              title: seriesName, type: row.type ? type : 'book', language: language === defaultLang && lu.language ? langFromCode(lu.language) : language,
              myStatus: myStatus || 'incomplete', pubStatus: pubStatus || 'unknown',
              isCollection: true, author: lu.authors?.join(', ') || row.author || '', publisher: lu.publisher || row.publisher || '',
              coverUrl: lu.coverUrl || '', description: lu.description || '', tags,
            });
            created = true;
          }
        } else {
          const exists = findWorkByTitle(db.works, lu.title);
          if (exists) work = exists;
          else {
            work = store.createWork({
              title: lu.title, type, language, myStatus: myStatus || 'incomplete', pubStatus: pubStatus || 'unknown',
              author: lu.authors?.join(', ') || row.author || '', publisher: lu.publisher || row.publisher || '',
              coverUrl: lu.coverUrl || '', description: lu.description || '', tags,
            });
            created = true;
          }
        }
        countWork(created);
        const itemTitle = seriesName && lu.seriesName ? lu.title : (title || '');
        const num = lu.seriesNumber ?? volume ?? 1;
        countItem(addOrUpdateItem(work, { title: itemTitle, number: num, isbn: lu.isbn13 || isbn, storage, quantity }));
        continue;
      }

      // 2. Title (+ optional series) — match existing first
      const baseTitle = series || title;
      let work = findWorkByTitle(db.works, baseTitle);
      let created = false;
      if (work) {
        summary.matchedExisting++;
      } else if (useMetadata) {
        const meta = type === 'book' || type === 'novel'
          ? await searchBook(baseTitle)
          : await searchManga(baseTitle);
        if (meta) {
          work = store.createWork({
            title: meta.title, originalTitle: meta.originalTitle || '', altTitles: meta.altTitles || [],
            author: meta.author || row.author || '', publisher: meta.publisher || row.publisher || '',
            publisherOriginal: meta.publisherOriginal || '', type: meta.type || type, language,
            myStatus: myStatus || 'incomplete', pubStatus: pubStatus || meta.pubStatus || 'unknown',
            tags: [...new Set([...(meta.tags || []), ...tags])], coverUrl: meta.coverUrl || '',
            description: meta.description || '', anilistId: meta.anilistId ?? null, mangaUpdatesId: meta.mangaUpdatesId ?? null,
            totalVolumesJP: meta.volumesJP ?? null, demography: meta.demography || '',
            isCollection: !!series, bbmUrl: meta.bbmUrl || '', bbmSlug: meta.bbmSlug || '',
          });
          created = true;
        } else {
          ({ work, created } = await upsertManualWork({
            title: baseTitle, author: row.author, publisher: row.publisher, type, language,
            myStatus, pubStatus, tags, isCollection: !!series,
          }));
          if (created) summary.createdWithoutMetadata++;
          else summary.matchedExisting++;
        }
      } else {
        ({ work, created } = await upsertManualWork({
          title: baseTitle, author: row.author, publisher: row.publisher, type, language,
          myStatus, pubStatus, tags, isCollection: !!series,
        }));
        if (created) summary.createdWithoutMetadata++;
        else summary.matchedExisting++;
      }
      if (created) summary.createdWorks++;
      const itemTitle = series ? title : '';
      const num = series ? (volume ?? 1) : volume;
      if (num !== null || itemTitle) {
        countItem(addOrUpdateItem(work, { title: itemTitle, number: num, isbn, storage, quantity }));
      }
    } catch (e) {
      summary.failed.push({ ...row, _reason: 'Error: ' + e.message });
    }
  }
  store.saveNow();
  return summary;
}

function addOrUpdateItem(work, fields) {
  const db = store.getDb();
  const existing = fields.isbn
    ? findItemByIsbn(db.items, work.id, fields.isbn)
    : findItemByNumber(db.items, work.id, fields.number);
  if (existing) {
    const patch = {};
    if (fields.storage) patch.storage = fields.storage;
    if (fields.quantity) patch.quantity = existing.quantity + (fields.quantity - 1);
    if (!existing.owned) patch.owned = true;
    if (!existing.isbn && fields.isbn) patch.isbn = fields.isbn;
    if (!existing.title && fields.title) patch.title = fields.title;
    store.updateItem(existing.id, patch);
    return { updated: true, item: store.getItem(existing.id) };
  }
  const item = store.createItem(work.id, { ...fields, owned: true });
  return { updated: false, item };
}

async function upsertManualWork(fields) {
  const existing = findWorkByTitle(store.getDb().works, fields.title);
  if (existing) return { work: existing, created: false };
  const work = store.createWork({
    title: fields.title, author: fields.author || '', publisher: normalizePublisher(fields.publisher || ''),
    type: fields.type, language: fields.language, myStatus: fields.myStatus || 'incomplete',
    pubStatus: fields.pubStatus || 'unknown', tags: fields.tags || [], isCollection: !!fields.isCollection,
    notes: fields.note || '',
  });
  return { work, created: true };
}

async function searchManga(q) {
  const res = await anilistSearch(q, 'MANGA', 6);
  const best = pickAnilist(res, q);
  if (!best) {
    const mu = await mangaUpdatesSearch(q, 3);
    const muBest = mu.find((r) => normalize(r.title) === normalize(q)) || mu[0];
    if (muBest) {
      return {
        title: muBest.title, originalTitle: muBest.originalTitle || '',
        altTitles: [],
        author: '', publisher: '', publisherOriginal: '',
        type: 'manga',
        pubStatus: 'unknown',
        tags: muBest.genres || [],
        coverUrl: muBest.coverUrl, description: muBest.description,
        anilistId: null, mangaUpdatesId: muBest.id, volumesJP: null, demography: '',
      };
    }
    return null;
  }
  return {
    title: best.title, originalTitle: best.titleNative || '',
    altTitles: [best.titleEnglish, ...(best.synonyms || [])].filter((t) => t && t !== best.title).slice(0, 5),
    author: '', publisher: '', publisherOriginal: '',
    type: ANILIST_TYPE[best.format] || 'manga',
    pubStatus: ANILIST_STATUS[best.status] || 'unknown',
    tags: [...(best.genres || []), ...(best.tags || [])].slice(0, 20),
    coverUrl: best.coverUrl, description: best.description,
    anilistId: best.id, mangaUpdatesId: null, volumesJP: best.volumes, demography: '',
  };
}

async function searchBook(q) {
  const res = await googleBooks(q, 5);
  if (res.length) return mapBookResult(res, q);
  // last resort: unofficial Goodreads scrape
  const gr = await goodreadsSearch(q, 3).catch(() => []);
  if (gr.length) return mapBookResult(gr, q);
  return null;
}

function mapBookResult(res, q) {
  const n = normalize(q);
  const best = res.find((r) => normalize(r.title) === n) || res.find((r) => normalize(r.title).includes(n)) || res[0];
  if (!best) return null;
  return {
    title: best.title, originalTitle: '',
    altTitles: best.subtitle ? [best.subtitle] : [],
    author: (best.authors || []).join(', '), publisher: normalizePublisher(best.publisher), publisherOriginal: '',
    type: 'book', pubStatus: 'unknown',
    tags: [], coverUrl: best.coverUrl, description: best.description,
    anilistId: null, mangaUpdatesId: null, volumesJP: null, demography: '',
  };
}

// ---------- Last import persistence ---------------------------------------

export function saveLastImport(summary) {
  const payload = {
    id: crypto.randomUUID(),
    time: new Date().toISOString(),
    summary,
    failed: summary.failed,
  };
  fs.mkdirSync(path.dirname(LAST_IMPORT_FILE), { recursive: true });
  fs.writeFileSync(LAST_IMPORT_FILE, JSON.stringify(payload, null, 2));
  return payload;
}

export function getLastImport() {
  try {
    return JSON.parse(fs.readFileSync(LAST_IMPORT_FILE, 'utf8'));
  } catch {
    return null;
  }
}

export async function failedToXlsx(failed) {
  if (!failed.length) return null;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Not found');
  const headers = Object.keys(failed[0]).filter((k) => !k.startsWith('_'));
  headers.push('Reason');
  ws.addRow(headers);
  failed.forEach((r) => ws.addRow([...headers.map((h) => (h === 'Reason' ? r._reason : r[h])), ].slice(0, headers.length)));
  ws.getRow(1).font = { bold: true };
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
