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

// Brazilian manga volume titles look like "O Verão em que Hikaru Morreu 6".
// Returns { series, volume, volumeTitle } when the trailing number looks like a volume
// (1–150), so plain books like "Fahrenheit 451" or "1984" are left alone.
export function parseBrVolumeTitle(title = '') {
  const t = String(title || '').trim();
  const m = t.match(/^(.*?)\s+(\d{1,3})$/);
  if (!m) return null;
  const stem = m[1].trim();
  const num = parseInt(m[2], 10);
  if (stem.length < 3 || num < 1 || num > 150) return null;
  return { series: stem, volume: num, volumeTitle: t };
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
