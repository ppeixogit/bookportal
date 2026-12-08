// exports.js — filtered list export to XLSX / CSV.
import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import { normalize } from './bbm.js';

export const TYPE_LABELS = {
  manga: 'Manga', hq: 'HQ/Comic', novel: 'Novel', book: 'Book',
  'light-novel': 'Light Novel', artbook: 'Artbook', other: 'Other',
};
export const MYSTATUS_LABELS = {
  incomplete: 'Incomplete', completed: 'Completed', dropped: 'Dropped', planned: 'Planned',
};
export const PUBSTATUS_LABELS = {
  ongoing: 'Ongoing', completed: 'Completed', hiatus: 'Hiatus', dropped: 'Dropped', unknown: 'Unknown',
};
export const LANGUAGE_LABELS = {
  'pt-BR': 'Portuguese (BR)', 'pt-PT': 'Portuguese (PT)', es: 'Spanish', en: 'English',
  ja: 'Japanese', fr: 'French', de: 'German', other: 'Other',
};

export function matchesFilters(works, items, f = {}) {
  const itemsByWork = new Map();
  for (const it of items) {
    if (!itemsByWork.has(it.workId)) itemsByWork.set(it.workId, []);
    itemsByWork.get(it.workId).push(it);
  }
  const q = normalize(f.q || '');
  return works.filter((w) => {
    const its = itemsByWork.get(w.id) || [];
    if (f.type && w.type !== f.type) return false;
    if (f.publisher && w.publisher !== f.publisher) return false;
    if (f.myStatus && w.myStatus !== f.myStatus) return false;
    if (f.pubStatus && w.pubStatus !== f.pubStatus) return false;
    if (f.language && w.language !== f.language) return false;
    if (f.tag && !(w.tags || []).includes(f.tag)) return false;
    if (f.storage && !its.some((i) => i.storage === f.storage)) return false;
    if (f.missingOnly && !its.some((i) => !i.owned)) return false;
    if (f.completedOnly && (its.filter((i) => i.owned).length === 0 || its.length === 0 || its.some((i) => !i.owned))) return false;
    if (q) {
      const hay = normalize(
        [w.title, w.originalTitle, w.author, w.publisher, (w.tags || []).join(' '), ...(w.altTitles || [])].join(' ')
      );
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function aggregate(work, items) {
  const its = items.filter((i) => i.workId === work.id);
  const owned = its.filter((i) => i.owned);
  const qty = owned.reduce((s, i) => s + (i.quantity || 0), 0);
  return {
    totalItems: its.length,
    ownedItems: owned.length,
    missingItems: its.length - owned.length,
    quantity: qty,
    storages: [...new Set(its.map((i) => i.storage).filter(Boolean))].join(', '),
  };
}

export function workRows(works, items) {
  return works.map((w) => {
    const a = aggregate(w, items);
    return {
      Title: w.title,
      'Original Title': w.originalTitle || '',
      Author: w.author || '',
      Publisher: w.publisher || '',
      'Publisher (original)': w.publisherOriginal || '',
      Type: TYPE_LABELS[w.type] || w.type,
      Language: LANGUAGE_LABELS[w.language] || w.language,
      'My Status': MYSTATUS_LABELS[w.myStatus] || w.myStatus,
      'Publisher Status': PUBSTATUS_LABELS[w.pubStatus] || w.pubStatus,
      Tags: (w.tags || []).join(', '),
      'Volumes/Books in list': a.totalItems,
      Owned: a.ownedItems,
      Missing: a.missingItems,
      'Copies owned': a.quantity,
      Storage: a.storages,
      Volumes: w.totalVolumes ?? '',
      'Volumes JP': w.totalVolumesJP ?? '',
      'Volumes BR': w.totalVolumesBR ?? '',
      'BBM URL': w.bbmUrl || '',
      'AniList ID': w.anilistId ?? '',
      Notes: w.notes || '',
    };
  });
}

export function itemRows(works, items) {
  const byId = new Map(works.map((w) => [w.id, w]));
  return items
    .map((i) => {
      const w = byId.get(i.workId);
      return {
        Work: w ? w.title : '(deleted)',
        '#': i.number ?? '',
        Title: i.title || '',
        Edition: i.edition || '',
        ISBN: i.isbn || '',
        Quantity: i.quantity ?? 1,
        Storage: i.storage || '',
        Owned: i.owned ? 'yes' : 'no',
        'Released BR': i.releasedBR || '',
        'Released JP': i.releasedJP || '',
        'Price BR': i.priceBR || '',
        Notes: i.notes || '',
      };
    })
    .sort((a, b) => a.Work.localeCompare(b.Work, 'pt') || (a['#'] || 0) - (b['#'] || 0));
}

export async function toXlsx(works, items, { filtered = false } = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Manga Portal';
  wb.created = new Date();
  const ws = wb.addWorksheet('Works');
  ws.columns = Object.keys(workRows(works, items)[0] || {}).map((h) => ({
    header: h, key: h, width: Math.min(40, Math.max(12, h.length + 6)),
  }));
  const rows = workRows(works, items);
  rows.forEach((r) => ws.addRow(r));
  ws.getRow(1).font = { bold: true };
  ws.autoFilter = { from: 'A1', to: `${String.fromCharCode(64 + ws.columns.length)}${rows.length + 1}` };

  const ws2 = wb.addWorksheet('Items');
  const irows = itemRows(works, items);
  ws2.columns = Object.keys(irows[0] || {}).map((h) => ({
    header: h, key: h, width: Math.min(40, Math.max(12, h.length + 6)),
  }));
  irows.forEach((r) => ws2.addRow(r));
  ws2.getRow(1).font = { bold: true };
  if (irows.length) ws2.autoFilter = { from: 'A1', to: `${String.fromCharCode(64 + ws2.columns.length)}${irows.length + 1}` };

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export function toCsv(works, items) {
  const rows = workRows(works, items);
  return Papa.unparse(rows);
}
