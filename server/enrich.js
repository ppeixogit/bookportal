// enrich.js — cross-source data complementing.
// When a work comes from one source (BBM, ISBN/BrasilAPI, AniList…), the other
// sources are queried automatically to fill empty fields. Auto-application only
// happens when a *single* confident match is found (exact normalized title,
// including each candidate's alternate/associated titles); ambiguous or partial
// matches are left untouched and can be applied manually from the work page
// ("Look up / complement" button), where the chosen source may overwrite.
import * as apis from './apis.js';
import * as bbm from './bbm.js';
import { normalize } from './bbm.js';
import * as store from './store.js';

const ANILIST_STATUS = {
  RELEASING: 'ongoing', FINISHED: 'completed', HIATUS: 'hiatus',
  CANCELLED: 'dropped', NOT_YET_RELEASED: 'ongoing',
};

const MU_STATUS = {
  'Ongoing': 'ongoing', 'In Progress': 'ongoing', 'Complete': 'completed', 'Completed': 'completed',
  'Discontinued': 'dropped', 'Cancelled': 'dropped', 'Hiatus': 'hiatus',
};

function mapMuStatus(s) {
  return MU_STATUS[s] || null;
}

// normalize a candidate from any source to a common enrich shape
export function mapAnilistEnrich(m) {
  if (!m) return null;
  return {
    source: 'anilist',
    sourceId: m.id,
    title: m.title,
    originalTitle: m.titleRomaji || m.titleNative || '',
    altTitles: [m.titleEnglish, ...(m.synonyms || [])].filter((t) => t && t !== m.title).slice(0, 5),
    author: '',
    publisher: '',
    publisherOriginal: '',
    coverUrl: m.coverUrl || '',
    description: m.description || '',
    tags: [...(m.genres || []), ...(m.tags || [])].slice(0, 25),
    volumes: m.volumes,
    totalVolumes: m.volumes,
    totalVolumesJP: m.volumes,
    totalVolumesBR: null,
    pubStatus: ANILIST_STATUS[m.status] || null,
    anilistId: m.id,
    mangaUpdatesId: null,
    bbmSlug: '',
    bbmUrl: '',
    year: m.startDate?.year ? String(m.startDate.year) : '',
    siteUrl: m.siteUrl || '',
  };
}

export function mapMangaUpdatesEnrich(m) {
  if (!m) return null;
  return {
    source: 'mangaupdates',
    sourceId: m.id,
    title: m.title,
    originalTitle: m.originalTitle || m.title || '',
    altTitles: m.jpTitle && m.jpTitle !== m.originalTitle ? [m.jpTitle] : [],
    author: m.author || '',
    publisher: '',
    publisherOriginal: m.publisherOriginal || '',
    coverUrl: m.coverUrl || '',
    description: m.description || '',
    tags: (m.genres || []).slice(0, 25),
    volumes: null,
    totalVolumes: null,
    totalVolumesJP: null,
    totalVolumesBR: null,
    pubStatus: mapMuStatus(m.status),
    anilistId: null,
    mangaUpdatesId: m.id,
    bbmSlug: '',
    bbmUrl: '',
    year: m.year || '',
    siteUrl: m.siteUrl || '',
  };
}

export function mapBbmEnrich(d) {
  if (!d) return null;
  return {
    source: 'bbm',
    sourceId: d.slug,
    title: d.title,
    originalTitle: d.originalTitle || '',
    altTitles: [],
    author: d.author || '',
    publisher: d.publisherBR || '',
    publisherOriginal: d.publisherJP || '',
    coverUrl: d.coverUrl || '',
    description: d.description || '',
    tags: d.demography ? [d.demography] : [],
    volumes: null,
    totalVolumes: d.totalVolumesBR,
    totalVolumesJP: d.totalVolumesJP,
    totalVolumesBR: d.totalVolumesBR,
    pubStatus: d.pubStatus || null,
    anilistId: null,
    mangaUpdatesId: null,
    bbmSlug: d.slug,
    bbmUrl: d.url || '',
    year: '',
    siteUrl: d.url || '',
  };
}

export function mapBookEnrich(b) {
  if (!b) return null;
  return {
    source: b.source || 'book',
    sourceId: b.id,
    title: b.title,
    originalTitle: '',
    altTitles: b.subtitle ? [b.subtitle] : [],
    author: (b.authors || []).join(', '),
    publisher: b.publisher || '',
    publisherOriginal: '',
    coverUrl: b.coverUrl || '',
    description: b.description || '',
    tags: [],
    volumes: null,
    totalVolumes: null,
    totalVolumesJP: null,
    totalVolumesBR: null,
    pubStatus: null,
    anilistId: null,
    mangaUpdatesId: null,
    bbmSlug: '',
    bbmUrl: '',
    year: b.publishedDate ? String(b.publishedDate) : '',
    siteUrl: b.siteUrl || '',
  };
}

// ---- confident matching ---------------------------------------------------

function workKeys(work) {
  return [work.title, work.originalTitle, ...(work.altTitles || [])]
    .map((t) => normalize(t))
    .filter((k) => k && k.length >= 3);
}

function candidateKeys(c) {
  return [c.title, c.originalTitle, ...(c.altTitles || [])]
    .map((t) => normalize(t))
    .filter((k) => k && k.length >= 3);
}

// Returns the single confident candidate or null.
// Strong = exact normalized-title match against any of the candidate's titles.
// Multiple strong matches with different ids → ambiguous → null.
export function pickConfident(work, candidates) {
  const keys = workKeys(work);
  const uniq = new Map();
  for (const c of candidates) {
    if (!c) continue;
    if (candidateKeys(c).some((k) => keys.includes(k))) {
      const k = `${c.source}:${c.sourceId}`;
      if (!uniq.has(k)) uniq.set(k, c);
    }
  }
  const arr = [...uniq.values()];
  return arr.length === 1 ? arr[0] : null;
}

function pickByKeys(keys, candidates) {
  const uniq = new Map();
  for (const c of candidates) {
    if (!c) continue;
    if (candidateKeys(c).some((k) => keys.includes(k))) {
      const k = `${c.source}:${c.sourceId}`;
      if (!uniq.has(k)) uniq.set(k, c);
    }
  }
  const arr = [...uniq.values()];
  return arr.length === 1 ? arr[0] : null;
}

// ---- applying -------------------------------------------------------------

// overwrite=false → only fill empty fields (automatic mode).
// overwrite=true  → the user explicitly chose this source: fill empty fields
// and overwrite description, publishers, volumes, links, original title.
// forceDescription → this source wins over descriptions set by other sources
// (used to give BBM's synopsis priority in automatic mode).
export function applyCandidate(work, cand, opts = {}) {
  const overwrite = opts.overwrite === true;
  const forceDescription = opts.forceDescription === true;
  const forceVolumes = opts.forceVolumes === true;
  const patch = {};
  const filled = [];
  const put = (field, value, force = overwrite) => {
    if (value != null && value !== '' && (force || !work[field])) {
      patch[field] = value;
      filled.push(field);
    }
  };
  put('originalTitle', cand.originalTitle);
  put('coverUrl', cand.coverUrl);
  put('description', cand.description, forceDescription);
  put('author', cand.author);
  put('publisher', cand.publisher);
  put('publisherOriginal', cand.publisherOriginal);
  put('totalVolumes', cand.totalVolumes, forceVolumes);
  put('totalVolumesJP', cand.totalVolumesJP);
  put('totalVolumesBR', cand.totalVolumesBR);
  const link = (field, value) => {
    if (value == null || value === '') return;
    const changed = overwrite || !work[field];
    patch[field] = value;
    if (changed) filled.push(field);
  };
  link('anilistId', cand.anilistId);
  link('mangaUpdatesId', cand.mangaUpdatesId);
  link('bbmSlug', cand.bbmSlug);
  link('bbmUrl', cand.bbmUrl);
  if (cand.altTitles?.length) {
    const merged = [...new Set([...(work.altTitles || []), ...cand.altTitles])].slice(0, 8);
    if (merged.length !== (work.altTitles || []).length) { patch.altTitles = merged; filled.push('altTitles'); }
  }
  if (cand.pubStatus && (overwrite || work.pubStatus === 'unknown')) {
    patch.pubStatus = cand.pubStatus;
    filled.push('pubStatus');
  }
  const mergedTags = [...new Set([...(work.tags || []), ...(cand.tags || [])])].slice(0, 30);
  if (mergedTags.length !== (work.tags || []).length) { patch.tags = mergedTags; filled.push('tags'); }
  if (Object.keys(patch).length) store.updateWork(work.id, patch);
  return filled;
}

// Find the BBM catalog page that really corresponds to this title.
// 1) fast path: slug-derived name matches; 2) slow path: site search by the
// national title (handles shortened slugs like "shinda"), then confirm against
// the page's "Título nacional" metadata.
async function findBbmMatch(work, query) {
  const q = normalize(query);
  if (!q || q.length < 3) return null;
  try {
    const titles = await bbm.listTitles();
    let slugs = titles.titles.filter((t) => normalize(t.title) === q).map((t) => t.slug);
    if (!slugs.length) {
      const found = await bbm.searchTitles(query).catch(() => []);
      slugs = found.map((f) => f.slug).slice(0, 3);
    }
    for (const slug of slugs) {
      try {
        const d = await bbm.getTitle(slug);
        if (!d) continue;
        const natKey = d.rawMeta ? Object.keys(d.rawMeta).find((k) => normalize(k) === normalize('Título nacional')) : null;
        const keys = [d.title, natKey ? d.rawMeta[natKey] : '', d.originalTitle]
          .map((t) => normalize(t))
          .filter(Boolean);
        if (keys.includes(q)) return d;
      } catch {}
    }
  } catch {}
  return null;
}

// ---- candidate search (for the manual "Look up" button) -------------------

export async function searchCandidates(work, q = '') {
  const query = (q || work.title || '').trim();
  const isBook = ['book', 'novel', 'light-novel'].includes(work.type);
  const out = [];
  if (isBook) {
    const books = await apis.googleBooks(query, 6).catch(() => []);
    books.forEach((b) => out.push(mapBookEnrich(b)));
  } else {
    const [al, mu] = await Promise.all([
      apis.anilistSearch(query, 'MANGA', 6).catch(() => []),
      apis.mangaUpdatesSearch(query, 4).catch(() => []),
    ]);
    al.forEach((m) => out.push(mapAnilistEnrich(m)));
    // MangaUpdates: fetch full records (authors, original title, publishers)
    for (const m of mu) {
      try {
        const detail = await apis.mangaUpdatesGet(m.id);
        out.push(mapMangaUpdatesEnrich(detail || m));
      } catch {
        out.push(mapMangaUpdatesEnrich(m));
      }
    }
    try {
      const bbmData = await findBbmMatch(work, query);
      if (bbmData) out.unshift(mapBbmEnrich(bbmData));
    } catch {}
  }
  return out.filter(Boolean);
}

// ---- auto enrichment ------------------------------------------------------

export async function enrichWork(work) {
  const applied = [];
  const skipped = [];
  const isBook = ['book', 'novel', 'light-novel'].includes(work.type);
  if (isBook) {
    const books = (await apis.googleBooks(work.title, 6).catch(() => [])).map(mapBookEnrich);
    const match = pickConfident(work, books);
    if (match) applied.push({ source: match.source, fields: applyCandidate(work, match) });
    else if (books.length > 1) skipped.push('books');
  } else {
    const [al, mu] = await Promise.all([
      apis.anilistSearch(work.title, 'MANGA', 6).catch(() => []).then((l) => l.map(mapAnilistEnrich)),
      apis.mangaUpdatesSearch(work.title, 3).catch(() => []),
    ]);
    const alMatch = pickConfident(work, al);
    if (alMatch) applied.push({ source: 'anilist', fields: applyCandidate(work, alMatch) });
    else if (al.length > 1) skipped.push('anilist');

    // MangaUpdates: verify through the full record's associated titles so a
    // PT translation like "O Verão em que Hikaru Morreu" matches confidently.
    const keys = workKeys(work);
    let muMatch = null;
    for (const c of mu.slice(0, 3)) {
      if (muMatch) break;
      try {
        const detail = await apis.mangaUpdatesGet(c.id);
        if (!detail) continue;
        const kset = [detail.title, ...(detail.associated || []).map((a) => a.title)]
          .map((t) => normalize(t))
          .filter(Boolean);
        if (kset.some((k) => keys.includes(k))) muMatch = mapMangaUpdatesEnrich(detail);
      } catch {}
    }
    if (!muMatch && work.mangaUpdatesId) {
      try {
        const detail = await apis.mangaUpdatesGet(work.mangaUpdatesId);
        if (detail) muMatch = mapMangaUpdatesEnrich(detail);
      } catch {}
    }
    if (muMatch) {
      applied.push({ source: 'mangaupdates', fields: applyCandidate(work, muMatch) });
      // chain: find the AniList entry via the romaji/JP titles MangaUpdates provides
      if (!work.anilistId) {
        const queries = [muMatch.title, muMatch.originalTitle].filter(Boolean);
        for (const q of queries) {
          try {
            const al2 = (await apis.anilistSearch(q, 'MANGA', 4).catch(() => [])).map(mapAnilistEnrich);
            const al2m = pickByKeys([normalize(q)], al2) || pickConfident(work, al2);
            if (al2m) {
              applied.push({ source: 'anilist', fields: applyCandidate(work, al2m) });
              break;
            }
          } catch {}
        }
      }
    } else if (mu.length > 1) {
      skipped.push('mangaupdates');
    }

    // BBM catalog (matched by slug name or national title via site search).
    // Applied with description + volume-count priority — but only for works that
    // were NOT imported from BBM themselves (those keep their per-edition counts).
    try {
      const d = await findBbmMatch(work, work.title);
      if (d) {
        const match = mapBbmEnrich(d);
        if (match) {
          const linked = !!work.bbmSlug;
          applied.push({ source: 'bbm', fields: applyCandidate(work, match, { forceDescription: !linked && !!match.description, forceVolumes: !linked && match.totalVolumes != null }) });
        }
      }
    } catch {}
  }
  const refreshed = store.getWork(work.id);
  return { applied: applied.filter((a) => a.fields.length), skipped, work: refreshed };
}
