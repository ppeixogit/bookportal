// util.js — shared helpers: publisher normalization, BR volume-title parsing.

// "Panini Comics" → "Panini", "Editora JBC" → "JBC", "Scholastic Inc." → "Scholastic".
// Leaves distinctive names like "Pipoca & Nanquim" or "NewPOP" untouched.
export function normalizePublisher(name = '') {
  let n = String(name || '').trim();
  if (!n) return '';
  n = n.replace(/^editora\s+/i, '');
  n = n.replace(
    /\s*,?\s*(editora|comics|books|mangas|mangás|mangá|group|inc\.?|llc|ltda\.?|publishing|press|entertainment|media|house|records|internacional|do brasil)\s*$/i,
    ''
  );
  n = n.replace(/\s*-\s*$/, '');
  return n.trim();
}

// Brazilian manga volume titles look like "O Verão em que Hikaru Morreu 6",
// "X - 07", "Bokurano: volume 8" or "XXX HOLIC … VOL.04".
// Returns { series, volume, volumeTitle } when the trailing number looks like a
// volume (1–150), so plain books like "Fahrenheit 451" or "1984" are left alone.
export function parseBrVolumeTitle(title = '') {
  const t = String(title || '').trim();
  const patterns = [
    /^(.*?)\s+(?:n[º°]?|#)?\s*0?(\d{1,3})\s*$/i, // "Série 6", "Série nº6"
    /^(.*?)[,:;]?\s*vol\.?\s*0?(\d{1,3})\s*$/i,  // "Série vol. 4", "Série, Vol. 1", "Série VOL.04"
    /^(.*?)[,:;]?\s*volume\s*0?(\d{1,3})\s*$/i,  // "Bokurano: volume 8"
    /^(.*?)\s*[-–—]\s*0?(\d{1,3})\s*$/,         // "X - 07"
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (!m) continue;
    let stem = m[1].trim();
    const num = parseInt(m[2], 10);
    if (stem.length < 2 || num < 1 || num > 150) continue;
    stem = stem
      .replace(/[\s,;:.!\-–—]+$/g, '')
      .replace(/\s*(?:vol\.?|volume|temporada|temp\.?)\s*$/i, '')
      .replace(/[\s,;:.!\-–—]+$/g, '')
      .trim();
    if (!stem) continue;
    return { series: stem, volume: num, volumeTitle: t };
  }
  return null;
}

export function langFromCode(code) {
  const c = String(code || '').toLowerCase();
  if (c.startsWith('pt')) return 'pt-BR';
  if (c.startsWith('es')) return 'es';
  if (c.startsWith('ja')) return 'ja';
  if (c.startsWith('en')) return 'en';
  if (c.startsWith('fr')) return 'fr';
  if (c.startsWith('de')) return 'de';
  return 'other';
}
