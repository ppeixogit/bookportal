// apis.js — metadata integrations: AniList (manga/anime), Google Books, Open Library (ISBN),
// BrasilAPI (Brazilian ISBNs), MangaUpdates (manga), Goodreads (books, unofficial scrape).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as cheerio from 'cheerio';
import { fileURLToPath } from 'node:url';
import { normalizePublisher, parseBrVolumeTitle, langFromCode } from './util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const CACHE_DIR = path.join(DATA_DIR, 'cache');
const UA = 'MangaPortal/1.0 (personal collection manager)';

fs.mkdirSync(CACHE_DIR, { recursive: true });

async function cachedHtmlFetch(url, ttlMs = 24 * 3600 * 1000) {
  const key = crypto.createHash('sha1').update(url).digest('hex');
  const file = path.join(CACHE_DIR, key + '.html');
  try {
    if (fs.existsSync(file)) {
      const st = fs.statSync(file);
      if (Date.now() - st.mtimeMs < ttlMs) return fs.readFileSync(file, 'utf8');
    }
  } catch {}
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', accept: 'text/html,application/xhtml+xml' },
    });
    if (!res.ok) { clearTimeout(timer); return null; }
    const html = await res.text();
    clearTimeout(timer);
    try { fs.writeFileSync(file, html); } catch {}
    return html;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

async function cachedFetch(url, opts = {}, ttlMs = 6 * 3600 * 1000) {
  const key = crypto.createHash('sha1').update(url + JSON.stringify(opts.body || '')).digest('hex');
  const file = path.join(CACHE_DIR, key + '.json');
  try {
    if (fs.existsSync(file)) {
      const c = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (c.s >= 200 && c.s < 300 && Date.now() - c.t < ttlMs) {
        return { ok: true, status: c.s, data: c.d, fromCache: true };
      }
    }
  } catch {}
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  try {
    const res = await fetch(url, {
      ...opts,
      signal: ctrl.signal,
      headers: { 'user-agent': UA, accept: 'application/json,text/html;q=0.9,*/*;q=0.8', ...(opts.headers || {}) },
    });
    const data = await res.json().catch(() => null);
    clearTimeout(timer);
    if (res.ok) {
      try { fs.writeFileSync(file, JSON.stringify({ t: Date.now(), s: res.status, d: data })); } catch {}
    }
    return { ok: res.ok, status: res.status, data, fromCache: false };
  } catch (e) {
    clearTimeout(timer);
    return { ok: false, status: 0, data: null, error: e.message };
  }
}

// ---------- AniList --------------------------------------------------------

const ANILIST_QUERY = `
query ($search: String, $id: Int, $type: MediaType) {
  Media(search: $search, id: $id, type: $type) {
    id
    idMal
    type
    format
    status
    volumes
    chapters
    title { romaji english native }
    synonyms
    description(asHtml: false)
    genres
    tags { name rank }
    averageScore
    popularity
    coverImage { large extraLarge }
    bannerImage
    siteUrl
    startDate { year month day }
    endDate { year month day }
  }
}`;

export async function anilistSearch(query, type = 'MANGA', limit = 8) {
  // Use the paginated Page query for search results.
  const gql = `
  query ($search: String, $type: MediaType, $perPage: Int) {
    Page(page: 1, perPage: $perPage) {
      media(search: $search, type: $type, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
        id
        idMal
        type
        format
        status
        volumes
        chapters
        title { romaji english native }
        synonyms
        description(asHtml: false)
        genres
        tags { name rank }
        averageScore
        popularity
        coverImage { large extraLarge }
        bannerImage
        siteUrl
        startDate { year month day }
        endDate { year month day }
      }
    }
  }`;
  const res = await cachedFetch(
    'https://graphql.anilist.co',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: gql, variables: { search: query, type, perPage: limit } }),
    },
    24 * 3600 * 1000
  );
  if (!res.ok || !res.data?.data?.Page?.media) return [];
  return res.data.data.Page.media.map(mapAnilist);
}

export async function anilistGet(id) {
  const res = await cachedFetch(
    'https://graphql.anilist.co',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: ANILIST_QUERY, variables: { id: Number(id) } }),
    },
    7 * 24 * 3600 * 1000
  );
  if (!res.ok || !res.data?.data?.Media) return null;
  return mapAnilist(res.data.data.Media);
}

function mapAnilist(m) {
  if (!m) return null;
  const tags = (m.tags || [])
    .slice()
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 12)
    .map((t) => t.name);
  return {
    source: 'anilist',
    id: m.id,
    malId: m.idMal,
    type: m.type,
    format: m.format,
    status: m.status, // RELEASING | FINISHED | HIATUS | CANCELLED | NOT_YET_RELEASED
    volumes: m.volumes,
    chapters: m.chapters,
    title: m.title?.romaji || m.title?.english || m.title?.native || '',
    titleRomaji: m.title?.romaji || '',
    titleEnglish: m.title?.english || '',
    titleNative: m.title?.native || '',
    synonyms: m.synonyms || [],
    description: (m.description || '').replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '').slice(0, 2000),
    genres: m.genres || [],
    tags,
    score: m.averageScore,
    coverUrl: m.coverImage?.extraLarge || m.coverImage?.large || '',
    bannerUrl: m.bannerImage || '',
    siteUrl: m.siteUrl || '',
    startDate: m.startDate,
    endDate: m.endDate,
  };
}

// ---------- Google Books ---------------------------------------------------

export async function googleBooks(query, limit = 8) {
  const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&maxResults=${limit}`;
  const res = await cachedFetch(url, {}, 24 * 3600 * 1000);
  if (!res.ok || !res.data?.items) {
    // Google Books anonymous quota can be exhausted (HTTP 429); fall back to Open Library.
    return openLibrarySearch(query, limit);
  }
  return res.data.items.map((it) => mapGoogleBook(it)).filter(Boolean);
}

export async function openLibrarySearch(query, limit = 8) {
  const fields = 'key,title,subtitle,author_name,first_publish_year,cover_i,isbn,publisher,publish_year,language,number_of_pages_median';
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=${limit}&fields=${fields}`;
  const res = await cachedFetch(url, {}, 24 * 3600 * 1000);
  if (!res.ok || !res.data?.docs) return [];
  return res.data.docs.map((d) => {
    const series = extractSeries(d.title || '', d.subtitle || '');
    return {
      source: 'openlibrary',
      id: d.key || '',
      title: d.title || '',
      subtitle: d.subtitle || '',
      authors: d.author_name || [],
      publisher: normalizePublisher((d.publisher || [])[0] || ''),
      publishedDate: d.first_publish_year ? String(d.first_publish_year) : '',
      description: '',
      isbn13: (d.isbn || []).find((x) => String(x).replace(/[^0-9Xx]/g, '').length === 13) || '',
      isbn10: (d.isbn || []).find((x) => String(x).replace(/[^0-9Xx]/g, '').length === 10) || '',
      language: (d.language || []).join(',') || '',
      pageCount: d.number_of_pages_median || null,
      coverUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : '',
      seriesName: series?.name || '',
      seriesNumber: series?.number || null,
    };
  });
}

function mapGoogleBook(it) {
  const vi = it.volumeInfo || {};
  const ids = vi.industryIdentifiers || [];
  const isbn13 = ids.find((x) => x.type === 'ISBN_13')?.identifier || '';
  const isbn10 = ids.find((x) => x.type === 'ISBN_10')?.identifier || '';
  const series = extractSeries(vi.title, vi.subtitle);
  return {
    source: 'google',
    id: it.id,
    title: series ? series.name : vi.title,
    subtitle: vi.subtitle || '',
    authors: vi.authors || [],
    publisher: normalizePublisher(vi.publisher || ''),
    publishedDate: vi.publishedDate || '',
    description: (vi.description || '').slice(0, 2000),
    isbn13,
    isbn10,
    language: vi.language || '',
    pageCount: vi.pageCount || null,
    coverUrl: vi.imageLinks?.thumbnail || vi.imageLinks?.smallThumbnail || '',
    seriesName: series?.name || '',
    seriesNumber: series?.number || null,
  };
}

export function extractSeries(title, subtitle = '') {
  const full = [title, subtitle].filter(Boolean).join(' ');
  // "Catching Fire (The Hunger Games #2)" / "Catching Fire (The Hunger Games, #2)"
  const m = full.match(/^(.+?)\s*[\(\[]\s*((?:the\s+)?[^()\[\]0-9,]{2,60}?)\s*[,:]?\s*#\s*(\d{1,3})\s*[\)\]]/i);
  if (m) return { name: m[2].trim(), number: parseInt(m[3], 10) };
  // "The Hunger Games #3: Mockingjay"
  const m2 = full.match(/^((?:the\s+)?[^#0-9]{2,60}?)\s*#\s*(\d{1,3})\s*[:–—-]?\s*(.+)?$/i);
  if (m2 && m2[3] && !/^\s*$/.test(m2[3])) return { name: m2[1].trim(), number: parseInt(m2[2], 10) };
  return null;
}

// ---------- BrasilAPI (Brazilian ISBNs) ------------------------------------

export async function brasilapiIsbn(isbn) {
  const clean = String(isbn || '').replace(/[^0-9Xx]/g, '');
  const url = `https://brasilapi.com.br/api/isbn/v1/${encodeURIComponent(clean)}`;
  const res = await cachedFetch(url, {}, 7 * 24 * 3600 * 1000);
  if (!res.ok || !res.data?.isbn) return null;
  const d = res.data;
  const parsed = parseBrVolumeTitle(d.title);
  return {
    source: 'brasilapi',
    id: 'br:' + clean,
    title: d.title || '',
    subtitle: d.subtitle || '',
    authors: d.authors || [],
    publisher: normalizePublisher(d.publisher || ''),
    publishedDate: d.year ? String(d.year) : '',
    description: (d.synopsis || '').slice(0, 2000),
    pageCount: d.page_count || null,
    coverUrl: d.cover_url || '',
    language: 'pt-BR',
    format: d.format || '',
    subjects: d.subjects || [],
    seriesName: parsed?.series || '',
    seriesNumber: parsed?.volume ?? null,
    volumeTitle: parsed?.volumeTitle || '',
  };
}

// ---------- MangaUpdates ---------------------------------------------------

export async function mangaUpdatesSearch(query, limit = 6) {
  const res = await cachedFetch(
    'https://api.mangaupdates.com/v1/series/search',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ search: query, perpage: limit }),
    },
    7 * 24 * 3600 * 1000
  );
  if (!res.ok || !res.data?.results) return [];
  return res.data.results.map((r) => mapMangaUpdates(r.record)).filter(Boolean);
}

export async function mangaUpdatesGet(id) {
  const res = await cachedFetch(`https://api.mangaupdates.com/v1/series/${encodeURIComponent(id)}`, {}, 7 * 24 * 3600 * 1000);
  if (!res.ok || !res.data) return null;
  return mapMangaUpdates(res.data);
}

function mapMangaUpdates(rec) {
  if (!rec) return null;
  // The record's main title is the romaji — preferred as the "original title".
  // Any CJK associated title (e.g. 光が死んだ夏) is kept as an alternate.
  const cjk = (rec.associated || []).map((a) => a.title).find((t) => /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(t)) || '';
  const author = [...new Set((rec.authors || []).map((a) => a.name).filter(Boolean))].join(', ');
  const pub = (rec.publishers || []).find((p) => /original/i.test(p.type || ''))?.publisher_name
    || (rec.publishers || [])[0]?.publisher_name || '';
  const status = rec.status ? String(rec.status.name || rec.status) : null;
  return {
    source: 'mangaupdates',
    id: rec.series_id,
    title: rec.title || '',
    originalTitle: rec.title || '',
    jpTitle: cjk,
    description: cleanMuText(rec.description || ''),
    coverUrl: rec.image?.url?.original || rec.image?.url?.thumb || '',
    genres: (rec.genres || []).map((g) => g.genre),
    tags: [],
    year: rec.year ? String(rec.year) : '',
    siteUrl: rec.url || '',
    type: 'manga',
    status,
    volumes: null,
    author,
    publisherOriginal: pub,
  };
}

function cleanMuText(s) {
  let t = String(s || '');
  // cut everything from the first metadata section onward — these are links
  // and credits, not part of the synopsis (markers may be **bolded**)
  const cut = t.search(
    /(?:\n|^)\s*\*{0,2}(?:Original Manga|Official English Translation|Official Translation|Related Series|Associated Names|Licensed \(in English\)|Japanese Publisher|Serialized In|Scanlation|Anime Start|User Reviews|Links|Translations)\*{0,2}\s*:/im
  );
  if (cut > 0) t = t.slice(0, cut);
  // drop source credits like "From Yen Press: " at the very start
  t = t.replace(/^\s*(?:From\s+[^:\n]+:\s*)+/i, '');
  // markdown / bbcode cleanup
  t = t
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\[url=([^\]]+)\]([^\[]*)\[\/url\]/gi, '$2')
    .replace(/\[b\]|\[\/b\]|\[i\]|\[\/i\]|\[s\]|\[\/s\]/gi, '')
    .replace(/\*([^*\n]+)\*/g, '$1');
  t = t.replace(/\n{3,}/g, '\n\n').trim();
  return t.slice(0, 1500);
}

// ---------- Goodreads (unofficial, last-resort book search) ----------------

export async function goodreadsSearch(query, limit = 5) {
  const html = await cachedHtmlFetch(`https://www.goodreads.com/search?q=${encodeURIComponent(query)}`, 24 * 3600 * 1000);
  if (!html) return [];
  const $ = cheerio.load(html);
  const out = [];
  $('tr[itemtype="http://schema.org/Book"]').each((i, tr) => {
    const $tr = $(tr);
    const a = $tr.find('a.bookTitle').first();
    const title = a.text().trim();
    if (!title) return;
    const img = $tr.find('img').first();
    let cover = (img.attr('src') || '').replace(/\._[A-Za-z0-9_]+_\./, '.');
    if (!/^https?:/.test(cover)) cover = '';
    const author = $tr.find('a.authorName').first().text().trim();
    const link = 'https://www.goodreads.com' + (a.attr('href') || '');
    const series = extractSeries(title, '');
    out.push({
      source: 'goodreads',
      id: 'gr:' + link,
      title: series ? series.name : title,
      subtitle: '',
      authors: author ? [author] : [],
      publisher: '',
      publishedDate: '',
      description: '',
      isbn13: '',
      isbn10: '',
      language: '',
      coverUrl: cover,
      seriesName: series?.name || '',
      seriesNumber: series?.number || null,
      siteUrl: link,
    });
  });
  return out.slice(0, limit);
}

// ---------- Amazon BR ISBN lookup (experimental, unofficial) ----------------
// Amazon blocks many server IPs with a bot check; on a home connection this
// usually works. Failures are reported gracefully to the user.

export async function amazonIsbnLookup(title, volume = 0) {
  const query = `${title}${volume ? ' ' + volume : ''}`.trim();
  if (!query) return { ok: false, error: 'Missing title' };
  const searchUrl = `https://www.amazon.com.br/s?k=${encodeURIComponent(query)}`;
  const html = await cachedHtmlFetch(searchUrl, 24 * 3600 * 1000);
  if (!html) {
    return { ok: false, error: 'Amazon did not respond (bot protection). Try again in a few minutes.' };
  }
  if (/captcha|api-services-support|Sorry, we just need to make sure/i.test(html)) {
    return { ok: false, error: 'Amazon asked for a captcha — try again later.' };
  }
  const asins = [...new Set([...html.matchAll(/data-asin="([A-Z0-9]{10})"/g)].map((m) => m[1]))].filter((a) => a && a !== '0000000000');
  if (!asins.length) return { ok: false, error: `No Amazon results for "${query}".` };
  let fetched = 0;
  for (const asin of asins.slice(0, 3)) {
    try {
      const page = await cachedHtmlFetch(`https://www.amazon.com.br/dp/${asin}`, 7 * 24 * 3600 * 1000);
      if (!page) continue;
      fetched++;
      const m13 = page.match(/ISBN-13[^0-9]{0,80}(97[89][- ]?\d{1,5}[- ]?\d{1,7}[- ]?\d{1,7}[- ]?\d)/i);
      const m10 = page.match(/ISBN-10[^0-9]{0,80}([\dXx]{1,5}[- ]?[\dXx]{1,7}[- ]?[\dXx]{1,7}[- ]?[\dXx])/i);
      const titleMatch = page.match(/<span id="productTitle"[^>]*>\s*([^<]{3,200})</);
      const imgMatch = page.match(/<img[^>]+id="landingImage"[^>]+src="([^"]+)"/) || page.match(/id="imgBlkFront"[^>]+src="([^"]+)"/);
      const clean = (s) => String(s || '').replace(/[- ]/g, '');
      if (clean(m13?.[1] || '').length === 13 || clean(m10?.[1] || '').length === 10) {
        return {
          ok: true,
          asin,
          isbn13: clean(m13?.[1] || ''),
          isbn10: clean(m10?.[1] || ''),
          title: (titleMatch?.[1] || '').trim(),
          coverUrl: imgMatch?.[1] || '',
          url: `https://www.amazon.com.br/dp/${asin}`,
        };
      }
    } catch {}
  }
  if (!fetched) {
    return { ok: false, error: 'Amazon loaded the search but blocked the product pages (bot check). Try again in a few minutes.' };
  }
  return { ok: false, error: `Found Amazon results for "${query}" but no ISBN in the product details.` };
}

// ---------- Brazilian bookstores ISBN lookup --------------------------------
// Estante Virtual, Booklover, … are more reliable than Amazon for BR manga
// ISBNs and expose them directly on the product pages.

export function slugifyBr(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-{2,}/g, '-');
}

const ISBN13_RE = /(97[89][\s-]?\d[\s-]?\d{3}[\s-]?\d{5}[\s-]?\d)/;

function extractIsbn13(html) {
  const m = html.match(ISBN13_RE) || html.match(/ISBN[^0-9]{0,40}(97[89][\s-]?\d[\s-]?\d{3}[\s-]?\d{5}[\s-]?\d)/i);
  return m?.[1] ? m[1].replace(/[^0-9]/g, '') : null;
}

function extractOgTitle(html) {
  const m = html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i) || html.match(/<title>([^<]+)<\/title>/i);
  return (m?.[1] || '').replace(/\s+/g, ' ').trim();
}

export async function brStoreIsbnLookup(title, volume = 0) {
  const seriesSlug = slugifyBr(title);
  const vol = String(volume || '');
  const volPadded = /^\d+$/.test(vol) ? vol.padStart(2, '0') : vol;
  if (!seriesSlug) return { ok: false, error: 'Missing title' };

  // 1) Estante Virtual search → product pages (lists every volume)
  try {
    // the volume-specific query can miss results; retry with the series name
    const queries = volume ? [`${seriesSlug}-${volPadded}`, seriesSlug] : [seriesSlug];
    // slugs come as "series-volume-01", "series-vol-01", "series-01" or "series-1"
    const rx = volume
      ? new RegExp(`${seriesSlug}-(?:vol(?:ume)?-)?(?:${volPadded}|${vol})(?:-|$)`, 'i')
      : new RegExp(seriesSlug, 'i');
    for (const q of queries) {
      const search = await cachedHtmlFetch(`https://www.estantevirtual.com.br/busca?q=${encodeURIComponent(q)}`, 12 * 3600 * 1000);
      if (!search) continue;
      const links = [...new Set([...search.matchAll(/href="(\/livro\/[^"]+)"/g)].map((m) => m[1]))]
        .filter((l) => rx.test(decodeURIComponent(l)));
      for (const link of links.slice(0, 4)) {
        const page = await cachedHtmlFetch(`https://www.estantevirtual.com.br${link}`, 7 * 24 * 3600 * 1000);
        if (!page) continue;
        const isbn = extractIsbn13(page);
        if (isbn) {
          return { ok: true, source: 'estantevirtual', isbn13: isbn, isbn10: '', title: extractOgTitle(page), url: `https://www.estantevirtual.com.br${link}` };
        }
      }
      if (links.length) break; // got candidates for this query, don't retry broader
    }
  } catch {}

  // 1b) Estante Virtual fallback for series whose slug differs (e.g. "10 Dance"):
  // search by the raw title and verify the product page actually matches it.
  if (volume) {
    try {
      const search2 = await cachedHtmlFetch(`https://www.estantevirtual.com.br/busca?q=${encodeURIComponent(title)}`, 12 * 3600 * 1000);
      if (search2) {
        const rx2 = new RegExp(`-(?:vol(?:ume)?-)?0?${vol}(?:-|$)`, 'i');
        const links2 = [...new Set([...search2.matchAll(/href="(\/livro\/[^"]+)"/g)].map((m) => m[1]))]
          .filter((l) => rx2.test(decodeURIComponent(l)));
        const words = String(title).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
          .split(/[^a-z0-9]+/).filter((x) => x.length >= 3).slice(0, 4);
        for (const link of links2.slice(0, 5)) {
          const page = await cachedHtmlFetch(`https://www.estantevirtual.com.br${link}`, 7 * 24 * 3600 * 1000);
          if (!page) continue;
          const isbn = extractIsbn13(page);
          if (!isbn) continue;
          const og = String(extractOgTitle(page)).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
          const hits = words.filter((wd) => og.includes(wd)).length;
          if (hits >= 2) {
            return { ok: true, source: 'estantevirtual', isbn13: isbn, isbn10: '', title: extractOgTitle(page), url: `https://www.estantevirtual.com.br${link}` };
          }
        }
      }
    } catch {}
  }

  // 2) Booklover — direct slug URL (redirects to the full product slug)
  if (volume) {
    try {
      const candidates = [`${seriesSlug}-${volPadded}`, `${seriesSlug}-vol-${volPadded}`, `${seriesSlug}-volume-${volPadded}`];
      for (const slug of candidates) {
        const page = await cachedHtmlFetch(`https://booklover.com.br/${encodeURIComponent(slug)}/`, 7 * 24 * 3600 * 1000);
        if (!page) continue;
        const isbn = extractIsbn13(page);
        if (isbn) {
          return { ok: true, source: 'booklover', isbn13: isbn, isbn10: '', title: extractOgTitle(page), url: `https://booklover.com.br/${slug}/` };
        }
      }
    } catch {}
  }

  // 3) Travessa — the product URL embeds the slug before /artigo/<uuid>
  try {
    const slug = volume ? `${seriesSlug}-${volPadded}` : seriesSlug;
    const search = await cachedHtmlFetch(`https://www.travessa.com.br/${encodeURIComponent(slug)}/`, 6 * 3600 * 1000);
    if (search) {
      const isbn = extractIsbn13(search);
      if (isbn) return { ok: true, source: 'travessa', isbn13: isbn, isbn10: '', title: extractOgTitle(search), url: `https://www.travessa.com.br/${slug}/` };
    }
  } catch {}

  return { ok: false, error: `ISBN not found on the Brazilian bookstores for "${title} ${volume}".` };
}

// ---------- Open Library / ISBN lookup -------------------------------------

export async function openLibraryIsbn(isbn) {
  const url = `https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(isbn)}&jscmd=data&format=json`;
  const res = await cachedFetch(url, {}, 24 * 3600 * 1000);
  if (!res.ok || !res.data) return null;
  const key = Object.keys(res.data).find((k) => /^ISBN:/.test(k));
  if (!key) return null;
  const d = res.data[key];
  let seriesName = '';
  let seriesNumber = null;
  const rawSeries = (d.series && d.series[0]) || null;
  if (rawSeries) {
    const sm = rawSeries.match(/^(.+?)\s*\((\d+)\)$/);
    if (sm) { seriesName = sm[1].trim(); seriesNumber = parseInt(sm[2], 10); }
    else seriesName = rawSeries.trim();
  }
  if (!seriesName) {
    const s = extractSeries(d.title || '', d.subtitle || '');
    if (s) { seriesName = s.name; seriesNumber = s.number; }
  }
  return {
    source: 'openlibrary',
    id: key,
    title: d.title || '',
    subtitle: d.subtitle || '',
    authors: (d.authors || []).map((a) => a.name),
    publisher: normalizePublisher((d.publishers || [])[0]?.name || ''),
    publishDate: d.publish_date || '',
    description: typeof d.notes === 'string' ? d.notes : '',
    pages: d.number_of_pages || null,
    coverUrl: d.cover ? (d.cover.large || d.cover.medium || d.cover.small || '') : '',
    seriesName,
    seriesNumber,
    isbn13: (d.identifiers?.isbn_13 || [])[0] || isbn,
    isbn10: (d.identifiers?.isbn_10 || [])[0] || '',
    language: '',
  };
}

export async function lookupIsbn(isbn) {
  const clean = String(isbn).replace(/[^0-9Xx]/g, '');
  if (!/^[0-9]{10}$|^[0-9]{13}$/.test(clean)) {
    return { ok: false, error: `Invalid ISBN: "${isbn}"` };
  }
  const [br, ol, gb] = await Promise.all([
    brasilapiIsbn(clean).catch(() => null),
    openLibraryIsbn(clean).catch(() => null),
    (async () => {
      const r = await googleBooks(`isbn:${clean}`, 3);
      return r.length ? r[0] : null;
    })().catch(() => null),
  ]);
  if (!br && !ol && !gb) {
    return { ok: false, error: `ISBN ${clean} not found in BrasilAPI, Open Library or Google Books` };
  }
  const isbn13 = clean.length === 13 ? clean : (gb?.isbn13 || ol?.isbn13 || toIsbn13(clean));
  const series = br?.seriesName || gb?.seriesName || ol?.seriesName || null;
  return {
    ok: true,
    isbn13,
    isbn10: gb?.isbn10 || ol?.isbn10 || (clean.length === 13 ? toIsbn10(clean) : clean),
    title: br?.title || gb?.title || ol?.title || '',
    subtitle: br?.subtitle || gb?.subtitle || ol?.subtitle || '',
    authors: gb?.authors?.length ? gb.authors : (ol?.authors?.length ? ol.authors : br?.authors || []),
    publisher: br?.publisher || gb?.publisher || ol?.publisher || '',
    publishedDate: br?.publishedDate || gb?.publishedDate || ol?.publishDate || '',
    description: br?.description || gb?.description || ol?.description || '',
    coverUrl: gb?.coverUrl || ol?.coverUrl || br?.coverUrl || '',
    language: br?.language || gb?.language || '',
    seriesName: series,
    seriesNumber: br?.seriesNumber ?? gb?.seriesNumber ?? null,
    volumeTitle: br?.volumeTitle || '',
    sources: [br && 'brasilapi', ol && 'openlibrary', gb && 'google'].filter(Boolean),
  };
}

export function toIsbn13(isbn10) {
  const base = '978' + isbn10.slice(0, 9);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += parseInt(base[i], 10) * (i % 2 === 0 ? 1 : 3);
  const check = (10 - (sum % 10)) % 10;
  return base + check;
}

export function toIsbn10(isbn13) {
  if (!isbn13.startsWith('978')) return isbn13;
  const base = isbn13.slice(3, 12);
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += parseInt(base[i], 10) * (10 - i);
  const check = (11 - (sum % 11)) % 11;
  return base + (check === 10 ? 'X' : String(check));
}
