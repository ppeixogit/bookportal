// Reads an import template (ISBN + Storage columns), looks up every ISBN via the
// portal's lookup chain (BrasilAPI → Open Library → Google Books, Goodreads
// fallback), groups the results by series so each collection gets ONE work with
// all its volumes, and writes an import-ready xlsx + a not-found list.
//
// Usage: node build_import_collections.mjs <path-to-template.xlsx>
// Default input: ./import-template.xlsx · Output: ./import-collections.xlsx
import ExcelJS from 'exceljs';
import { lookupIsbn, goodreadsSearch } from './server/apis.js';
import { parseBrVolumeTitle } from './server/util.js';

const SRC = process.argv[2] || 'import-template.xlsx';
const OUT = 'import-collections.xlsx';

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(SRC);
const ws = wb.worksheets[0];
const rows = [];
ws.eachRow((row, n) => {
  if (n === 1) return; // header
  const isbn = String(row.getCell(1).value ?? '').replace(/[^0-9Xx]/g, '');
  const storage = String(row.getCell(2).value ?? '').trim();
  if (/^\d{13}$/.test(isbn)) rows.push({ isbn, storage });
});
console.log(`read ${rows.length} ISBNs`);

const found = [];
const notFound = [];
for (const r of rows) {
  let lu = await lookupIsbn(r.isbn);
  if (!lu.ok && r.isbn.startsWith('977')) {
    // magazine prefix — probably a typo for 978...
    const fixed = '978' + r.isbn.slice(3);
    const alt = await lookupIsbn(fixed);
    if (alt.ok) {
      lu = alt;
      console.log('FIX  ', r.isbn, '→ treated as', fixed);
    }
  }
  if (!lu.ok) {
    // last resort: Goodreads search by the raw ISBN
    const gr = await goodreadsSearch(r.isbn, 2).catch(() => []);
    if (gr.length && gr[0].isbn13) {
      lu = gr[0];
      lu.ok = true;
      lu.sources = ['goodreads'];
      console.log('GR   ', r.isbn, '→', lu.title);
    }
  }
  if (!lu.ok) {
    notFound.push({ ...r, reason: lu.error });
    console.log('MISS ', r.isbn, '—', lu.error);
    continue;
  }
  // non-BR results may still carry "Series, Vol. N" in the title
  if (!lu.seriesName && lu.title) {
    const p = parseBrVolumeTitle(lu.title);
    if (p) { lu.seriesName = p.series; lu.seriesNumber = p.volume; }
  }
  found.push({ ...r, lu });
  console.log('OK   ', r.isbn, '→', lu.title, '| series:', lu.seriesName || '(none)', '| vol:', lu.seriesNumber ?? 1, '|', lu.publisher, `[${lu.sources?.join('+')}]`);
}

// group by series (case/accent-insensitive); prefer the nicer-cased name
const groups = new Map(); // key -> {name, items}
const keyFor = (name) => norm(name);
const capsScore = (s) => (String(s).match(/[A-ZÀ-Ü]/g) || []).length;
for (const r of found) {
  const name = r.lu.seriesName || r.lu.title;
  const key = keyFor(name);
  if (!groups.has(key)) groups.set(key, { name, items: [] });
  const g = groups.get(key);
  g.items.push(r);
  if (capsScore(name) < capsScore(g.name)) g.name = name;
}

const out = new ExcelJS.Workbook();
const sheet = out.addWorksheet('Import');
sheet.columns = [
  { header: 'Title', key: 'title', width: 46 },
  { header: 'Volume / #', key: 'volume', width: 12 },
  { header: 'ISBN', key: 'isbn', width: 18 },
  { header: 'Type', key: 'type', width: 10 },
  { header: 'Language', key: 'language', width: 12 },
  { header: 'Storage / Location', key: 'storage', width: 18 },
];
const LANG_FIX = { eng: 'en', en: 'en', por: 'pt-BR', pt: 'pt-BR', spa: 'es', es: 'es', jpn: 'ja', ja: 'ja', fre: 'fr', fr: 'fr', ger: 'de', de: 'de' };

const ordered = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt'));
for (const g of ordered) {
  g.items.sort((a, b) => (a.lu.seriesNumber ?? 1) - (b.lu.seriesNumber ?? 1));
  // a group is "manga" when any of its volumes came from BrasilAPI as a series
  const groupIsManga = g.items.some((r) => (r.lu.sources || []).includes('brasilapi') && r.lu.seriesName);
  for (const r of g.items) {
    const isBr = (r.lu.sources || []).includes('brasilapi');
    sheet.addRow({
      title: g.name,
      volume: r.lu.seriesNumber ?? 1,
      isbn: r.isbn,
      type: groupIsManga ? 'manga' : 'book',
      language: isBr ? 'pt-BR' : (LANG_FIX[String(r.lu.language || '').toLowerCase().slice(0, 3)] || LANG_FIX[String(r.lu.language || '').slice(0, 2)] || 'en'),
      storage: r.storage,
    });
  }
}
sheet.getRow(1).font = { bold: true };

const nf = out.addWorksheet('Not found');
nf.columns = [
  { header: 'ISBN', key: 'isbn', width: 18 },
  { header: 'Reason', key: 'reason', width: 70 },
  { header: 'Storage / Location', key: 'storage', width: 18 },
];
for (const r of notFound) nf.addRow({ isbn: r.isbn, reason: r.reason, storage: r.storage });
nf.getRow(1).font = { bold: true };

await out.xlsx.writeFile(OUT);
console.log(`\nwrote ${OUT}: ${ordered.length} collections, ${found.length} volumes, ${notFound.length} not found`);
for (const g of ordered) console.log(`  ${g.name} → ${g.items.length} volume(s) [${g.items.map((i) => i.lu.seriesNumber ?? 1).sort((a, b) => a - b).join(',')}]`);
