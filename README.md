# 📚 Manga & Books Portal

A personal web portal to manage your manga, HQ and book collection — built with Brazilian manga collectors in mind, but works for Spanish, English and Japanese editions too.

Everything runs **locally** on your computer. Your data lives in `data/db.json` (with automatic backups in `data/backups/`).

## 🚀 How to run

1. Double-click **`start.bat`**.
2. Your browser opens at **http://localhost:8721** (keep the black window open — it is the server; press `Ctrl+C` to stop).

Requirements: Node.js 18+ (start.bat finds the one bundled with DeepSeek Harness automatically, or install Node LTS from [nodejs.org](https://nodejs.org)). Internet connection is only needed for online lookups (AniList, Google Books, blogbbm.com). On the very first run, start.bat installs the dependencies and prepares the environment (needs internet for that step only).

Manual start: `node server/index.js` · Change port: `set PORT=9000 && node server/index.js`.

## ✨ Features

| Area | What it does |
|---|---|
| **Library grid** | Cover grid of all works with title, original title, author, type, language, status badges and owned/missing progress. Standalone books (no collection) show a "Book" badge instead of volume progress. |
| **Work page** | Click any card: volumes/books as cards with `Volume #` or book title, ISBN, quantity (default 1), storage location (e.g. "Box 2"), owned/missing toggle. Shows **missing volumes too**, so you know what to buy. |
| **Table edit (batch)** | Spreadsheet-like view of the whole library: edit any field inline (title, original title, author, publisher, type, language, statuses, tags), expand a row (▼) to edit its volumes/books, and multi-select rows to batch edit, mark completed/ongoing, or delete. |
| **Overview** | Dashboard with collection stats: works, entries, copies, missing-to-buy, completed works, plus charts by type, language, my status, publisher status, top publishers and a collection-completeness list. |
| **Collections** | Books in a series ("Hunger Games", "Maze Runner") are grouped under the collection name; opening it lists every book, including ones you don't have. |
| **Metadata** | Title, original title, author, publisher, publisher status (ongoing/completed/hiatus/dropped), your status (incomplete/completed/dropped/planned), type (manga, HQ, novel, book…), language, tags, demography, volumes JP/BR, description, notes. |
| **Filters** | By title/author (search), type, publisher, storage, my status, publisher status, language, tag, and "missing only". |
| **Export** | Current filtered list or full list to **Excel (.xlsx)** (2 sheets: Works + Items) or CSV — button in the toolbar. |
| **Add work** | Manual, search **AniList + MangaUpdates** (manga — covers, genres, tags, status, original titles), search **Google Books / Open Library / Goodreads** (novels/books), or browse the full **blogbbm.com** Brazilian manga catalog. |
| **ISBN lookup** | On a work page, type an ISBN → auto-fills title, authors, publisher and cover from **BrasilAPI** (Brazilian ISBNs, best for BR editions — includes volume-number parsing like "O Verão em que Hikaru Morreu 6"), Open Library and Google Books. |
| **Cross-source complementing** | When you add a work from one source (BBM, ISBN, AniList…), the portal automatically queries the others and fills only the empty fields — but only when a single confident title match is found; ambiguous matches are left blank. On every work page, **"Look up / complement"** searches all sources and lets you pick the correct result yourself. |
| **blogbbm.com** | Browse/import all ~1,280 Brazilian manga (title list via sitemaps). On a BBM-imported work, **"Sync missing volumes from BBM checklist"** adds every BR volume with release dates and prices (released → optionally marked owned; future volumes → added as missing). |
| **AniList volumes** | "Add missing JP volumes" fills volumes 1..N (as missing) using AniList's volume count. |
| **Release alerts** | Daily check of blogbbm weekly releases + AniList JP volume counts → in-app 🔔 alerts for your ongoing works, and (optionally) an **email** summary. "Check now" button included. |
| **Batch import** | Upload CSV or XLSX: ISBN-only lists (auto-filled online, not-found rows downloadable), Title+Volume lists (matched to existing works or searched online), full manual lists with any columns. |
| **Templates** | Pick exactly which columns you need, download a .xlsx/.csv template with example rows, fill, upload. |
| **Backup** | Download/restore full data as JSON; automatic daily backups (30 kept). |

## 📥 Batch import format

Columns (any order, case/accent-insensitive, aliases accepted — e.g. `Editora` = Publisher):

`Title, Series / Collection, Volume / #, ISBN, Author, Publisher, Type, Language, My Status, Publisher Status, Tags, Storage / Location, Quantity`

Behavior per row:
- **ISBN present** → looked up on Open Library + Google Books. If the ISBN resolves to a series ("The Hunger Games #2") or a `Series` column is set, the book is attached to that collection. If the ISBN is not found and the row has no title, the row goes to the **not-found list** (downloadable as .xlsx/.csv).
- **Title (+ Volume)** → first matched against your existing collection (same work gets the volume added; duplicates update quantity/storage), then searched on AniList (manga/HQ) or Google Books (books). If nothing is found online, the work is still created with the row's data (flagged as "created manually").
- **Series / Collection** → groups the row's book under that collection work (e.g. `Catching Fire` + Series `The Hunger Games`).

Accepted values: Type `manga, hq, novel, book, light novel, artbook, other` (aliases in PT/EN accepted) · Language `pt-BR, pt-PT, es, en, ja, fr, de` · Statuses accept PT/EN (`em publicação`, `completo`, `hiato`, `cancelado`, `dropped`, `completed`…). Tags separated by `,` or `;`.

## 📧 Email alerts (optional)

Settings → fill the SMTP form (Gmail: host `smtp.gmail.com`, port `587`, your account + an [app password](https://support.google.com/accounts/answer/185833)) → **Send test email**. The portal then emails a list whenever new volumes of your ongoing works are detected.

## 🕸 blogbbm.com crawling

- Title list: fetched from the site's sitemaps, cached 24 h (Refresh button forces update).
- Checklist/volume pages: fetched on demand, cached 6 h.
- Weekly releases: latest 2 posts from the "Lançamentos da Semana" category, cached 3 h.
- All requests use a polite user agent and are only made when you (or the daily alert check) need them.

## 🔌 API endpoints (for curious users)

`GET /api/state` · `POST/PATCH/DELETE /api/works[/:id]` · `POST /api/works/:id/items` · `PATCH/DELETE /api/items/:id` · `POST /api/works/:id/items/lookup-isbn` · `POST /api/works/:id/items/missing` · `GET /api/search/anilist?q=` · `GET /api/search/google?q=` · `GET /api/lookup/isbn?isbn=` · `GET /api/anilist/:id` · `POST /api/bbm/list|title|import` · `GET /api/bbm/weekly` · `POST /api/alerts/check` · `GET /api/export.xlsx|csv?f={filters}` · `GET /api/template?fields=…&format=xlsx|csv` · `POST /api/import` · `GET /api/import/failed` · `GET/PUT /api/settings` · `POST /api/smtp/test` · `GET /api/backup` · `POST /api/backup/restore`

## 🔐 Login / read-only visitors

Settings → **Login / access**: enable "Require login" and choose a password. Once enabled:

- **Visitors** can browse the whole collection (grid, work pages, overview, BBM catalog) — every edit control is hidden and the API rejects any write without a session.
- **Signed-in users** (password + 30-day session) can do everything. The header shows a "Sign in" link for visitors; signed-in users sign out from Settings.

## ☁ Hosting / Google Cloud (recommended)

**Cloud Run is the best fit**: it runs the *whole* portal (frontend + API + storage volume) and gives you a free **https:// URL** — which also makes the mobile ISBN camera scan work.

### Deploy in 3 steps

1. **Install & login** to the Google Cloud CLI ([install](https://cloud.google.com/sdk/docs/install)) and run:
   ```bash
   gcloud auth login
   gcloud config set project my-book-portal-21ebb   # or your project id
   ```
2. **Create a storage bucket for the data** (the database lives there so it survives restarts/redeploys):
   ```bash
   gcloud storage buckets create gs://my-book-portal-data --location=us-central1
   ```
3. **Deploy** (from this folder — Cloud Build uses the included `Dockerfile`):
   ```bash
   gcloud run deploy my-book-portal \
     --source . \
     --region us-central1 \
     --port 8080 \
     --allow-unauthenticated \
     --execution-environment gen2 \
     --set-env-vars DATA_DIR=/data \
     --add-volume name=mpdata,type=cloud-storage,bucket=my-book-portal-data \
     --add-volume-mount volume=mpdata,mount-path=/data
   ```

The command prints your URL, e.g. `https://my-book-portal-xxxx.a.run.app` — that **is the portal**. (Your Firebase site can simply redirect to it, or you can keep the Firebase frontend and point `window.PORTAL_API` at this URL — but the Cloud Run URL alone already serves everything.)

Notes:

- The free tier covers a personal portal comfortably (Cloud Run always-free tier + GCS free tier for the tiny db.json).
- Data persists in the GCS bucket via the mounted volume — backups are automatic (daily `data/backups`).
- Enable the login in *Settings* and the portal is publicly browsable but only you can edit.

### No billing? Free HTTPS tunnel (zero cost)

Cloud Run requires a billing account (its free tier then costs $0). If you don't want to link a card, keep the portal on your PC and expose it with Cloudflare Tunnel:

1. Install once: `winget install cloudflare.cloudflared`
2. Run `start.bat` (portal), then `tunnel.bat` → it prints a public `https://….trycloudflare.com` URL.
3. Open that URL on any device (the mobile ISBN camera works — it's HTTPS).

Your PC must stay on while using the portal. For a permanent URL, create a free Cloudflare account and a named tunnel.

### Fallback: any VPS (DigitalOcean, Hetzner, …)

Same as above without the volume flags — just upload the folder, `pnpm install`, `node scripts/flatten.mjs`, `node server/index.js` and point `window.PORTAL_API` at it (or use the VM's IP directly).

## 🛠 Troubleshooting

- **"Port 8721 already in use"** → close the other instance, or run `set PORT=9000 && node server/index.js`.
- **Windows Firewall prompt** → allow (private networks); the server only listens on your machine.
- **Browser can't reach the portal** → make sure the black console window is still open.
- **Email test fails** → double-check the app password, port 587 (or 465 + SSL/TLS checkbox) and that "less secure apps"/2FA settings allow it.
- **Import "not found" rows** → ISBNs from some BR publishers aren't in Open Library/Google Books; add a Title column so the row still gets created.
- **Reinstall dependencies** → `node server/index.js` errors about missing modules: run `pnpm install` (or `npm install`) in this folder.

## ⚖ Data sources

[AniList](https://anilist.co) · [MangaUpdates](https://www.mangaupdates.com) (manga metadata) · [BrasilAPI](https://brasilapi.com.br) (Brazilian ISBNs) · [Google Books](https://developers.google.com/books) · [Open Library](https://openlibrary.org) · [Goodreads](https://www.goodreads.com) (unofficial, last-resort book search) · [blogbbm.com](https://blogbbm.com) — Biblioteca Brasileira de Mangás (Brazilian release data). Respect each service's terms; this tool caches aggressively and only fetches on demand. When Google Books' anonymous daily quota is exhausted (HTTP 429), book lookups automatically fall back to Open Library and Goodreads.

> **Publisher names are normalized** ("Panini Comics" → "Panini", "Editora JBC" → "JBC") everywhere, including when you save them, so the whole library stays aligned.

> ⏰ Note on email alerts: the portal must be **running** for the daily check to happen (e.g. leave it open, or open it once a day). It checks the blogbbm weekly-release posts and AniList volume counts for your "ongoing" works, shows alerts in the 🔔 menu, and emails you if SMTP is configured in Settings.
