# 📚 Manga & Books Portal

A self-hosted catalog system for manga, HQ and book collections — built around **Brazilian publishing data**, but language-aware for Spanish, English, Japanese, French and German editions.

The portal merges metadata from **7+ external sources** (BrasilAPI, AniList, MangaUpdates, Google Books, Open Library, Goodreads, blogbbm.com and Brazilian bookstore catalogs) into one clean collection view: what you own, what's missing, what just released, and where each copy is stored.

Everything is yours: a single Node.js server, a JSON database with automatic backups, and no external account required.

<!--
  SCREENSHOTS
  Add 3–5 images here (library grid, work page, overview, ISBN scan, table edit).
  Suggested folder: docs/screenshots/*.png
  ![Library grid](docs/screenshots/library.png)
-->

## ✨ Highlights

| Area | What it does |
|---|---|
| **Library grid** | Cover grid with title, original title, author, type, language, status badges and owned/missing progress. Standalone books and single-volume works get their own compact presentation. |
| **Work page** | Volumes as cards with `Volume #` / book title, **ISBN**, quantity, **storage location**, owned/missing toggle and per-edition labels. Missing volumes are auto-generated up to the known edition count. |
| **Multi-edition collections** | Series with several Brazilian publications (e.g. Evangelion 1ª–4ª edição) import as **separate collections per edition**, with correct per-edition volume counts, publishers and prices. |
| **Single-volume works** | ISBN / quantity / storage / owned live directly on the work card — no "Vol. 1" card. |
| **Auto status** | Single-volume works are always "completed" as a publication; owning every volume of a completed publication auto-completes your status. Renaming a series renames its auto-titled volumes. |
| **Table edit (batch)** | Spreadsheet view of the whole library: inline editing, expandable rows for volumes, multi-select batch edit/delete. |
| **Overview** | Dashboard: works, copies, missing-to-buy, completion charts by type / language / status / publisher + a collection-completeness ranking. |
| **Filters & export** | Filter by title/author, type, publisher, storage, statuses, language, tag, missing-only — export the filtered or full list to **Excel (2 sheets)** or CSV. |
| **Add work** | Manual · **AniList + MangaUpdates** search · **Google Books / Open Library / Goodreads** search · full **blogbbm.com** BR catalog browser. |
| **ISBN lookup** | **BrasilAPI** first (BR ISBNs, volume-number parsing), then Open Library + Google Books. Dedupe-aware: adding an ISBN you already have just marks the volume owned. |
| **ISBN finder** | One click searches **Estante Virtual / Booklover / Travessa** (Amazon as fallback) for a volume's ISBN — per card or for all empty ISBN fields at once. |
| **Camera barcode scan** | Native `BarcodeDetector` scan on the ISBN tab (mobile; needs HTTPS/localhost). |
| **Cross-source complementing** | Adding from one source auto-queries the others and fills *empty* fields **only when a single confident title match exists** — ambiguous matches stay blank. "Look up / complement" lets you pick the right source manually. |
| **Release alerts** | Daily check of blogbbm's weekly BR releases + AniList JP volume counts → in-app 🔔 alerts + optional **email** (with collection covers). |
| **Batch import** | CSV/XLSX with selectable template columns, automatic online fill, matching against existing collections, and a downloadable not-found list. |
| **Login / read-only** | Optional password gate: visitors browse everything, only signed-in users can edit (sessions last 30 days). |
| **Backup** | One-click JSON backup/restore + automatic daily backups (last 30 kept). |

## 🏗 Architecture

- **Backend** — Node.js + Express (ESM). JSON file storage (`data/db.json`) with atomic writes, debounced saves and rotating backups. A daily scheduler runs the release checks; background jobs fill ISBNs and enrich works.
- **Frontend** — framework-free SPA (`public/`): hash router, vanilla JS (~2k lines), custom CSS design system (soft-UI, Material Symbols, Inter).
- **Data model** — `works` (title, alt titles, author, publishers, statuses, tags, volume counts per edition, source IDs) · `items` (volume #, title, ISBN, quantity, storage, owned, edition, release dates/prices) · `alerts` · `settings` (SMTP, auth, defaults).

```
server/
  index.js      Express app: routes, auth middleware, scheduler
  store.js      JSON persistence + CRUD + auto-status rules
  apis.js       AniList · MangaUpdates · Google Books · Open Library ·
                Goodreads · BrasilAPI · bookstore ISBN chain · Amazon fallback
  bbm.js        blogbbm.com crawlers (REST catalog, checklist/edition parser,
                weekly releases, national-title search)
  enrich.js     cross-source reconciliation: confidence matching, field
                filling rules, per-source priorities
  imports.js    CSV/XLSX parsing, templates, batch import engine
  exports.js    Excel/CSV generation + server-side filtering
  alerts.js     release detection, SMTP email, scheduler
  util.js       publisher normalization, BR volume-title parsing
public/          SPA (index.html, app.js, styles.css)
scripts/         flatten.mjs (pnpm junction workaround for Windows)
```

**Source reconciliation rules:** auto-fill only happens on an exact normalized-title match across a source's titles (including alternate/associated titles). If sources disagree, nothing is auto-applied; the user resolves it with "Look up / complement". BBM (BR) data wins over other sources for descriptions and BR volume counts; publisher names are normalized ("Panini Comics" → "Panini").

## 🚀 Quick start (local)

1. Install Node.js 18+ (or LTS from [nodejs.org](https://nodejs.org)).
2. Double-click **`start.bat`** — dependencies install on first run, the browser opens at **http://localhost:8721**.

Manual: `pnpm install` → `node scripts/flatten.mjs` (Windows/pnpm junction workaround) → `node server/index.js`.
Environment: `PORT` (default 8721) · `DATA_DIR` (default `./data`; used by containers).

## 📥 Batch import format

Columns (case/accent-insensitive, PT/EN aliases accepted):

`Title, Series / Collection, Volume / #, ISBN, Author, Publisher, Type, Language, My Status, Publisher Status, Tags, Storage / Location, Quantity`

- **ISBN** → looked up online (BrasilAPI → Open Library → Google Books); series parsed from the title, grouped under `Series` or the `Title` column when they differ from the lookup's full title. Unknown ISBNs land in the downloadable **not-found list**.
- **Title + Volume** → matched against existing collections first, then searched online; duplicates update quantity/storage instead of duplicating.
- Types: `manga, hq, novel, book, light novel, artbook, other` · Languages: `pt-BR, pt-PT, es, en, ja, fr, de` · Statuses accept PT/EN values.

## 🔌 API (subset)

`GET /api/state` · `POST/PATCH/DELETE /api/works[/:id]` · `POST/PATCH/DELETE /api/items[/:id]` · `POST /api/works/:id/items/lookup-isbn` · `POST /api/works/:id/items/missing` · `POST /api/works/:id/fill-isbns` · `POST /api/works/:id/enrich` · `GET /api/works/:id/lookup` · `POST /api/works/:id/enrich-apply` · `GET /api/search/anilist|google|manga` · `GET /api/lookup/isbn[?isbn=]` · `GET /api/lookup/isbn/find` · `GET /api/lookup/isbn/amazon` · `POST /api/bbm/list|title|import` · `GET /api/bbm/weekly` · `POST /api/alerts/check` · `GET /api/export.xlsx|csv?f={filters}` · `GET /api/template` · `POST /api/import` · `GET /api/import/failed` · `GET/PUT /api/settings` · `POST /api/auth/login|logout` · `POST /api/smtp/test` · `GET /api/backup` · `POST /api/backup/restore`

## 🔐 Login / read-only

Settings → **Login / access** → enable and set a password. Visitors then browse everything (grid, work pages, overview, BBM catalog) with all edit controls hidden; the API rejects writes with 401 without a session. Passwords are scrypt-hashed; sessions last 30 days.

## ☁ Deployment

**Google Cloud Run** (recommended — runs the whole portal with HTTPS, which also enables the camera scan):

1. `gcloud auth login && gcloud config set project <your-project>`
2. `gcloud storage buckets create gs://my-book-portal-data --location=us-central1`
3. Run **`deploy-cloud.bat`** (or the equivalent `gcloud run deploy` with the `--add-volume` flags — see the script). Data persists in the GCS bucket via the mounted volume.

A `Dockerfile` is included; `PORT=8080` and `DATA_DIR=/data` are set for Cloud Run.

**No billing?** Use the free Cloudflare Tunnel path: `winget install cloudflare.cloudflared`, run `start.bat`, then `tunnel.bat` → public HTTPS URL (PC must stay on).

**Firebase Hosting** can serve the frontend only — point `window.PORTAL_API` (in `public/index.html`) at a hosted API, or simply redirect your Firebase site to the Cloud Run URL (`firebase.json`/`.firebaserc` are preconfigured).

## 🕸 Data sources

[AniList](https://anilist.co) · [MangaUpdates](https://www.mangaupdates.com) · [BrasilAPI](https://brasilapi.com.br) · [Google Books](https://developers.google.com/books) · [Open Library](https://openlibrary.org) · [Goodreads](https://www.goodreads.com) (unofficial, last resort) · [blogbbm.com](https://blogbbm.com) — Biblioteca Brasileira de Mangás · [Estante Virtual](https://www.estantevirtual.com.br) / [Booklover](https://booklover.com.br) / [Travessa](https://www.travessa.com.br) (ISBN lookups) · Amazon BR (experimental fallback).

Everything is cached aggressively and fetched only on demand. Google Books quota exhaustion (HTTP 429) falls back automatically. Respect each service's terms.

## 🗺 Roadmap

- [ ] **AI collection insights** (LLM-powered summaries, gap analysis, next-buy recommendations)
- [ ] Unit tests for the parsers, normalization and reconciliation matcher
- [ ] Frontend module split + GitHub Actions CI
- [ ] Amazon buy links/prices on volume cards (BBM checklists already carry Amazon links + BR prices)

## 📄 License

[MIT](LICENSE)
