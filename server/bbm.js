// bbm.js — blogbbm.com crawlers: sitemap title list, per-title checklist, weekly releases.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as cheerio from 'cheerio';
import { fileURLToPath } from 'node:url';
import { normalizePublisher } from './util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
// persistent data dir (DATA_DIR env for cloud hosts); cache + catalog live there
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const CACHE_DIR = path.join(DATA_DIR, 'cache');
const TITLES_FILE = path.join(DATA_DIR, 'bbm-titles.json');
const UA = 'MangaPortal/1.0 (personal collection manager; low frequency)';

fs.mkdirSync(CACHE_DIR, { recursive: true });

async function fetchHtml(url, ttlMs = 6 * 3600 * 1000) {
  const key = crypto.createHash('sha1').update(url).digest('hex');
  const file = path.join(CACHE_DIR, key + '.html');
  try {
    if (fs.existsSync(file)) {
      const st = fs.statSync(file);
      if (Date.now() - st.mtimeMs < ttlMs) {
        return fs.readFileSync(file, 'utf8');
      }
    }
  } catch {}
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    clearTimeout(timer);
    try { fs.writeFileSync(file, html); } catch {}
    return html;
  } catch (e) {
    clearTimeout(timer);
    throw new Error(`Failed to fetch ${url}: ${e.message}`);
  }
}

function parseXmlUrls(xml) {
  const out = [];
  const re = /<loc>([^<]+)<\/loc>/g;
  let m;
  while ((m = re.exec(xml))) out.push(m[1].trim());
  return out;
}

// JSON fetch with file cache (used for the WordPress REST search)
async function fetchJson(url, ttlMs = 6 * 3600 * 1000) {
  const key = crypto.createHash('sha1').update(url).digest('hex');
  const file = path.join(CACHE_DIR, key + '.json');
  try {
    if (fs.existsSync(file)) {
      const st = fs.statSync(file);
      if (Date.now() - st.mtimeMs < ttlMs) return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
  } catch {}
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'user-agent': UA, accept: 'application/json' },
    });
    if (!res.ok) { clearTimeout(timer); return null; }
    const data = await res.json();
    clearTimeout(timer);
    try { fs.writeFileSync(file, JSON.stringify(data)); } catch {}
    return data;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

// Search the /manga/ catalog by the real national title via the WordPress REST
// API. This finds pages whose slug was shortened (e.g. "shinda" for
// "O Verão em que Hikaru Morreu"), which slug-based matching cannot.
export async function searchTitles(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  const url = `https://blogbbm.com/wp-json/wp/v2/pages?search=${encodeURIComponent(q)}&per_page=8`;
  const data = await fetchJson(url);
  if (!Array.isArray(data)) return [];
  return data
    .filter((p) => /^https:\/\/blogbbm\.com\/manga\/[a-z0-9-]+\/$/i.test(p.link || ''))
    .map((p) => ({ slug: (p.link.match(/\/manga\/([a-z0-9-]+)\/$/i) || [])[1], title: p.title?.rendered || '', url: p.link }));
}

function slugToTitle(slug) {
  return slug
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

// ---------- 1. Full list of manga titles -----------------------------------
// Prefers the WordPress REST API (child pages of /manga/), which carries the
// real national titles even when the slug is shortened ("callof" →
// "Canções da Noite"). Falls back to the Jetpack sitemaps (slug-derived names).

function decodeHtmlEntities(s) {
  return cheerio.load(`<div>${s}</div>`).text().trim();
}

async function listTitlesViaRest() {
  const parent = await fetchJson(
    'https://blogbbm.com/wp-json/wp/v2/pages?slug=manga&_fields=id',
    24 * 3600 * 1000
  );
  const pid = parent?.[0]?.id;
  if (!pid) throw new Error('BBM parent page not found');
  const titles = [];
  const seen = new Set();
  for (let page = 1; page <= 30; page++) {
    const data = await fetchJson(
      `https://blogbbm.com/wp-json/wp/v2/pages?parent=${pid}&per_page=100&page=${page}&_fields=slug,title,link`,
      24 * 3600 * 1000
    );
    if (!Array.isArray(data) || !data.length) break;
    for (const p of data) {
      const slug = (p.slug || '').toLowerCase();
      if (!/^[a-z0-9-]+$/.test(slug) || seen.has(slug)) continue;
      seen.add(slug);
      titles.push({
        slug,
        title: decodeHtmlEntities(p.title?.rendered || slugToTitle(slug)),
        url: p.link || `https://blogbbm.com/manga/${slug}/`,
      });
    }
    if (data.length < 100) break;
  }
  if (!titles.length) throw new Error('BBM catalog empty');
  return titles;
}

async function listTitlesViaSitemaps() {
  const index = await fetchHtml('https://blogbbm.com/sitemap-index-1.xml', 24 * 3600 * 1000);
  const sitemaps = parseXmlUrls(index).filter((u) => /\/sitemap-\d+\.xml$/.test(u));
  const titles = [];
  const seen = new Set();
  for (const sm of sitemaps) {
    let xml;
    try {
      xml = await fetchHtml(sm, 24 * 3600 * 1000);
    } catch {
      continue;
    }
    for (const url of parseXmlUrls(xml)) {
      const m = url.match(/^https:\/\/blogbbm\.com\/manga\/([a-z0-9-]+)\/$/i);
      if (m) {
        const slug = m[1].toLowerCase();
        if (!seen.has(slug)) {
          seen.add(slug);
          titles.push({ slug, title: slugToTitle(slug), url });
        }
      }
    }
  }
  return titles;
}

export async function listTitles(force = false) {
  if (!force) {
    try {
      if (fs.existsSync(TITLES_FILE)) {
        const c = JSON.parse(fs.readFileSync(TITLES_FILE, 'utf8'));
        if (c.t && Date.now() - c.t < 24 * 3600 * 1000) return c;
      }
    } catch {}
  }
  let titles = null;
  let source = 'rest';
  try {
    titles = await listTitlesViaRest();
  } catch (e) {
    console.warn('[bbm] REST catalog failed, falling back to sitemaps:', e.message);
    source = 'sitemaps';
    titles = await listTitlesViaSitemaps();
  }
  titles.sort((a, b) => a.title.localeCompare(b.title, 'pt'));
  const result = { t: Date.now(), count: titles.length, titles, source };
  fs.writeFileSync(TITLES_FILE, JSON.stringify(result));
  return result;
}

// ---------- 2. Per-title checklist page ------------------------------------

const BR_STATUS_RULES = [
  [/cancelad/i, 'dropped'],
  [/hiato|pausa/i, 'hiatus'],
  [/complet|finalizad|encerrad/i, 'completed'],
  [/em publica|em andamento|em pré|aguardando/i, 'ongoing'],
];

export async function getTitle(slug, force = false) {
  const url = `https://blogbbm.com/manga/${encodeURIComponent(slug)}/`;
  const html = await fetchHtml(url, force ? 0 : 6 * 3600 * 1000);
  const $ = cheerio.load(html);

  const title = ($('h1.ht-main-title').first().text() || slugToTitle(slug)).trim();
  const ogImage = $('meta[property="og:image"]').attr('content') || '';

  // Metadata block: <strong>Label</strong>: value
  const meta = {};
  const strongP = $('.entry-content p').filter((i, el) => $(el).find('strong').length > 0).first();
  strongP.find('strong').each((i, el) => {
    const label = $(el).text().trim().replace(/:$/, '');
    // value = text after the <strong> until next <strong>/<br>
    let node = el.nextSibling;
    const parts = [];
    while (node && (node.type === 'text' || node.type === 'tag' && node.name === 'br')) {
      if (node.type === 'text') parts.push(node.data);
      node = node.nextSibling;
    }
    meta[label] = parts.join(' ').replace(/\s+/g, ' ').trim().replace(/^:\s*/, '');
  });
  // labels vary in capitalization ("Editora brasileira" vs "Editora Brasileira")
  const metaGet = (label) => {
    const n = normalize(label);
    const key = Object.keys(meta).find((k) => normalize(k) === n);
    return key ? meta[key] : '';
  };

  const author = metaGet('Autor') || metaGet('Roteiro') || '';
  const demography = metaGet('Demografia') || '';
  const publisherBR = normalizePublisher(metaGet('Editora brasileira') || '');
  const publisherJP = normalizePublisher(metaGet('Editora original') || '');

  const volJP = parseVolumesText(metaGet('Volumes no Japão') || metaGet('Nº de volumes no Japão'));
  let volBR = parseVolumesText(metaGet('Volumes no Brasil') || metaGet('Nº de volumes no Brasil'));

  let pubStatus = 'unknown';
  const brTxt = (metaGet('Volumes no Brasil') || '') + ' ' + (metaGet('Situação') || '');
  for (const [re, status] of BR_STATUS_RULES) {
    if (re.test(brTxt)) { pubStatus = status; break; }
  }

  // Checklist tables — edition-aware. Pages like /manga/evangelion/ have one
  // volume table per "Nª PUBLICAÇÃO BRASILEIRA (…)" section; each table's rows
  // get the edition label. Pages without edition headings keep legacy behavior.
  const volumes = [];
  const editions = [];
  const covers = {};
  let current = null;
  let inCovers = false;
  let standaloneTables = 0;
  $('.entry-content').children().each((i, el) => {
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'p') {
      const txt = $(el).text().replace(/\s+/g, ' ').trim();
      if (/^CAPAS\s/i.test(txt)) { inCovers = true; current = null; return; }
      if (inCovers) return;
      const m = txt.match(/^(\d{1,2})\s*[ªº°]?\s*PUBLICA[ÇC][ÃA]O(?:\s+BRASILEIRA)?(?:\s*\(([^)]+)\))?/i);
      if (m) {
        const ordinal = `${parseInt(m[1], 10)}ª`;
        const label = `${ordinal} Publicação Brasileira`;
        current = {
          name: txt,
          label,
          ordinal,
          publisherFull: (m[2] || '').trim(),
          publisher: normalizePublisher((m[2] || '').split('/')[0].trim()),
          details: '',
          volumes: [],
        };
        editions.push(current);
        return;
      }
      if (current && !current.details && /^(In[ií]cio|Editora|Formato|Preço|Detalhes|Miolo)/i.test(txt)) {
        current.details = txt;
      }
      return;
    }
    if (tag !== 'table') return;
    const $t = $(el);
    const head = $t.find('tr').first().text();
    if (!/Vol/i.test(head) || !/Brasil/i.test(head)) return;
    // within an edition section, keep only the first (printed) table —
    // later tables are digital editions with duplicated volumes
    if (current && current.volumes.length) return;
    let printed;
    if (current) printed = true;
    else { standaloneTables++; printed = standaloneTables === 1; }
    const hasJp = /Jap[ãa]o/i.test(head);
    const brIdx = hasJp ? 2 : 1;
    const priceIdx = hasJp ? 3 : 2;
    const buyIdx = hasJp ? 4 : 3;
    $t.find('tr').slice(1).each((j, tr) => {
      const tds = $(tr).find('td');
      if (tds.length < 2) return;
      const numText = $(tds[0]).text().replace(/[#№]/g, '').trim();
      let num = parseInt(numText, 10);
      if (!num && /[uú]nico/i.test(numText)) num = 1; // single-volume works ("Único")
      const jp = $(tds[1]).text().trim();
      const brCell = $(tds[brIdx]);
      const brText = brCell.text().replace(/\s+/g, ' ').trim();
      const brLink = brCell.find('a').attr('href') || '';
      const price = ($(tds[priceIdx]).text() || '').trim();
      const buyLink = ($(tds[buyIdx]).find('a').attr('href') || '').trim();
      if (!num) return;
      // combined publications pack several "N – date" entries per cell
      const entries = [...brText.matchAll(/(\d{1,3})\s*[–—-]\s*(\d{2}\/\d{2}\/\d{4}|\d{2}\/\d{4})/g)];
      const make = (n, brRaw) => {
        const vol = {
          number: n,
          releasedJP: jp,
          releasedBR: '',
          plannedBR: '',
          priceBR: price,
          buyLink,
          sourceLink: brLink || url,
          printed,
          edition: current ? current.label : '',
        };
        let released = /^\d{2}\/\d{2}\/\d{4}$/.test(brRaw);
        if (!released) {
          const my = brRaw.match(/^(\d{2})\/(\d{4})$/);
          if (my) released = new Date(Number(my[2]), Number(my[1]), 1).getTime() < Date.now();
        }
        if (!released) {
          // textual dates like "Dezembro de 2009"
          const tx = brRaw.match(/^(janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+(?:de\s+)?(\d{4})$/i);
          if (tx) released = Number(tx[2]) <= new Date().getFullYear();
        }
        if (released) vol.releasedBR = brRaw; else vol.plannedBR = brRaw;
        return vol;
      };
      if (entries.length) {
        for (const [, bn, bd] of entries) {
          const vol = make(parseInt(bn, 10), bd);
          volumes.push(vol);
          if (current) current.volumes.push(vol);
        }
      } else {
        const vol = make(num, brText);
        volumes.push(vol);
        if (current) current.volumes.push(vol);
      }
    });
  });
  volumes.sort((a, b) => a.number - b.number || (a.edition || '').localeCompare(b.edition || '', 'pt'));
  editions.sort((a, b) => a.ordinal.localeCompare(b.ordinal, 'pt', { numeric: true }));

  // Covers from checklist images: data-image-title "Title #NN"
  $('.entry-content img[data-image-title]').each((i, img) => {
    const t = $(img).attr('data-image-title') || '';
    const m = t.match(/#\s*(\d{1,4})\s*$/);
    if (m) covers[parseInt(m[1], 10)] = $(img).attr('data-orig-file') || $(img).attr('src') || '';
  });

  const coverUrl = covers[1] || covers[Math.min(...Object.keys(covers).map(Number))] || ogImage;

  const description = $('.entry-content p').filter((i, el) => {
    const txt = $(el).text().trim();
    return txt.length > 120 && !$(el).find('strong').length;
  }).first().text().trim();

  // fallbacks for multi-edition pages that lack the summary metadata block
  const finalPublisherBR = publisherBR || editions[0]?.publisher || '';
  if (!volBR && volumes.length) volBR = Math.max(...volumes.map((v) => v.number));

  return {
    source: 'bbm',
    slug,
    url,
    title,
    originalTitle: metaGet('Título original') || '',
    author,
    demography,
    publisherBR: finalPublisherBR,
    publisherJP,
    prePublication: metaGet('Pré-publicação') || '',
    totalVolumesJP: volJP,
    totalVolumesBR: volBR,
    pubStatus,
    coverUrl,
    description,
    volumes,
    editions,
    covers,
    rawMeta: meta,
  };
}

function parseVolumesText(txt = '') {
  const m = String(txt).match(/(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}

// ---------- 3. Weekly releases ---------------------------------------------

export async function getWeeklyPosts(limit = 2) {
  const cat = await fetchHtml('https://blogbbm.com/category/lancamentos-da-semana/', 3 * 3600 * 1000);
  const $ = cheerio.load(cat);
  const posts = [];
  $('article, .viral-pro-post').find('h1 a, h2 a, .entry-title a').each((i, a) => {
    const href = $(a).attr('href') || '';
    const txt = $(a).text().trim();
    if (/mangas-que-sairam-esta-semana/i.test(href) && !posts.some((p) => p.url === href)) {
      posts.push({ url: href, title: txt });
    }
  });
  // fallback: any link containing the weekly slug
  if (!posts.length) {
    $('a[href]').each((i, a) => {
      const href = $(a).attr('href') || '';
      if (/mangas-que-sairam-esta-semana/i.test(href) && !posts.some((p) => p.url === href)) {
        posts.push({ url: href, title: $(a).text().trim() });
      }
    });
  }
  return posts.slice(0, limit);
}

export async function parseWeeklyPost(postUrl) {
  const html = await fetchHtml(postUrl, 6 * 3600 * 1000);
  const $ = cheerio.load(html);
  const dateRange = ($('h1.entry-title').first().text() || '').match(/\((\d{2}\/\d{2}\/\d{4})\s+a\s+(\d{2}\/\d{2}\/\d{4})\)/);
  const entries = [];
  const seen = new Set();
  $('.entry-content figure').each((i, fig) => {
    const img = $(fig).find('img').first();
    const imageTitle = img.attr('data-image-title') || '';
    const desc = img.attr('data-image-description') || '';
    let m = imageTitle.match(/^(.+?)\s*[#№]\s*(\d{1,4})\s*(?:\((?:FINAL|ÚLTIMO|ÚLTIMO VOLUME)\))?\s*$/i);
    if (!m) return;
    const name = m[1].replace(/\s*&\s*#8211;.*$/, '').replace(/&#8211;/g, '-').trim();
    const volume = parseInt(m[2], 10);
    const dm = desc.match(/Data:\s*(\d{2}\/\d{2}\/\d{4})/i);
    const key = `${name}__${volume}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({
      title: name,
      volume,
      date: dm ? dm[1] : '',
      cover: img.attr('data-orig-file') || img.attr('src') || '',
      permalink: img.attr('data-permalink') || '',
      distributed: true,
    });
  });
  // "VOLUMES AINDA NÃO DISTRIBUÍDOS" tables → mark matching entries as not distributed
  $('.entry-content table').each((i, t) => {
    const $t = $(t);
    const h = $t.find('tr').first().text();
    if (!/não distribu[ií]dos/i.test(h)) return;
    $t.find('tr').slice(1).each((j, tr) => {
      const txt = $(tr).text().replace(/\s+/g, ' ').trim();
      const m = txt.match(/^(.+?)\s*[#№]?\s*(\d{1,4})/i);
      if (!m) return;
      const name = m[1].trim();
      const volume = parseInt(m[2], 10);
      const e = entries.find((x) => normalize(x.title) === normalize(name) && x.volume === volume);
      if (e) e.distributed = false;
    });
  });
  entries.sort((a, b) => a.title.localeCompare(b.title, 'pt') || a.volume - b.volume);
  return {
    url: postUrl,
    title: $('h1.entry-title').first().text().trim(),
    dateRange: dateRange ? { from: dateRange[1], to: dateRange[2] } : null,
    entries,
  };
}

export async function getWeekly(limit = 2) {
  const posts = await getWeeklyPosts(limit);
  const results = [];
  for (const p of posts) {
    try {
      results.push(await parseWeeklyPost(p.url));
    } catch (e) {
      console.warn('[bbm] weekly parse failed for', p.url, e.message);
    }
  }
  return results;
}

// ---------- shared normalizer (also used by alerts/imports) ----------------

export function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
