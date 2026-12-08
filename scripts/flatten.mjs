// flatten.mjs — materializes pnpm's junction-based node_modules into real
// directories (fully nested), so Node's module resolution works even when the
// environment does not resolve directory junctions/symlinks during realpath.
// Idempotent: safe to run after any `pnpm install`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const NM = path.join(ROOT, 'node_modules');
const PNPM = path.join(NM, '.pnpm');
const MARKER = path.join(NM, '.flat-deps');

function isLink(p) {
  try {
    if (fs.lstatSync(p).isSymbolicLink()) return true;
    // Some environments report directory junctions as plain directories in
    // lstat; fall back to comparing realpaths.
    return fs.realpathSync.native(path.resolve(p)) !== path.resolve(p);
  } catch { return false; }
}

function resolveLink(p) {
  try {
    const r = fs.realpathSync.native(p);
    if (r && r !== p) return r;
  } catch {}
  try {
    let t = fs.readlinkSync(p);
    t = t.replace(/^\\\\\?\\/, '');
    if (!path.isAbsolute(t)) t = path.resolve(path.dirname(p), t);
    return t;
  } catch {}
  return null;
}

function copyDir(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true, dereference: true, force: true, errorOnExist: false });
}

function scanPkgDir(pkgStore, rawName) {
  // returns { self: <path to the package's own dir>, deps: [<junction paths>] }
  const inner = path.join(pkgStore, 'node_modules');
  const first = rawName.split('/')[0];
  let self = null;
  const deps = [];
  let entries;
  try {
    entries = fs.readdirSync(inner, { withFileTypes: true });
  } catch {
    return { self, deps };
  }
  for (const e of entries) {
    const p = path.join(inner, e.name);
    if (isLink(p)) deps.push(p);
    else if (e.isDirectory() && e.name === first) {
      // the package's own dir (scoped ones live one level deeper)
      self = rawName.includes('/') ? path.join(p, rawName.split('/')[1]) : p;
    }
  }
  return { self, deps };
}

let count = 0;

// Phase 0: move top-level junction entries aside (they collide with real-dir
// copies, and the environment may forbid unlinking reparse points).
const JUNK = path.join(NM, '.junk-links');
for (const e of fs.readdirSync(NM, { withFileTypes: true })) {
  if (e.name.startsWith('.')) continue;
  const p = path.join(NM, e.name);
  if (isLink(p)) {
    fs.mkdirSync(JUNK, { recursive: true });
    fs.renameSync(p, path.join(JUNK, e.name));
  }
}

// Phase 1: copy every package dir (from the virtual store) to a real top-level
// dir and give each one its exact dependency versions in a nested node_modules.
for (const e of fs.readdirSync(PNPM, { withFileTypes: true })) {
  if (!e.isDirectory() || !e.name.includes('@')) continue;
  // e.name looks like "cheerio@1.2.0" or "@fast-csv+format@4.3.5"
  const parts = e.name.split('@');
  const version = parts.pop();
  const rawName = parts.join('@').replace(/\+/g, '/');
  const { self, deps } = scanPkgDir(path.join(PNPM, e.name), rawName);
  if (!self || !fs.existsSync(self)) {
    console.warn('[flatten] skipping package with no self dir:', e.name);
    continue;
  }
  const dest = path.join(NM, ...rawName.split('/'));
  copyDir(self, dest);
  count++;
  for (const j of deps) {
    try {
      const target = resolveLink(j);
      if (!target || !fs.existsSync(target)) {
        console.warn('[flatten] skipping dangling link', j);
        continue;
      }
      const nested = path.join(dest, 'node_modules', path.basename(j));
      copyDir(target, nested);
    } catch (err) {
      console.warn('[flatten] skipping dep link', j, err.message);
    }
  }
}

fs.writeFileSync(MARKER, new Date().toISOString() + '\n');
console.log(`[flatten] materialized ${count} packages into flat node_modules.`);
