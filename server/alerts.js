// alerts.js — release checking (blogbbm weekly + AniList JP volumes) and email via SMTP.
import nodemailer from 'nodemailer';
import * as store from './store.js';
import { normalize, getWeekly, getWeeklyPosts, parseWeeklyPost } from './bbm.js';
import { anilistGet } from './apis.js';

function matchEntry(work, entryTitle) {
  const candidates = [work.title, work.originalTitle, ...(work.altTitles || [])];
  const nEntry = normalize(entryTitle);
  if (nEntry.length < 4) return false;
  for (const c of candidates) {
    const nc = normalize(c);
    if (nc.length < 4) continue;
    if (nc === nEntry || nEntry.includes(nc) || nc.includes(nEntry)) return true;
  }
  return false;
}

export function maxOwnedVolume(workId) {
  const items = store.getItems(workId).filter((i) => i.number != null);
  return items.length ? Math.max(...items.map((i) => i.number)) : 0;
}

export async function checkReleases({ source = 'both', dryRun = false } = {}) {
  const db = store.getDb();
  const settings = db.settings;
  const created = [];
  const works = db.works.filter((w) => {
    if (w.myStatus === 'dropped') return false;
    if (settings.alerts.matchOngoingOnly && w.pubStatus !== 'ongoing') return false;
    return true;
  });
  const weekly = source === 'bbm' || source === 'both' ? await getWeekly(2) : [];
  for (const post of weekly) {
    for (const entry of post.entries) {
      for (const w of works) {
        if (!matchEntry(w, entry.title)) continue;
        const max = maxOwnedVolume(w.id);
        if (entry.volume > max) {
          const dedupe = `bbm:${w.id}:${entry.volume}:${post.url}`;
          if (db.alerts.some((a) => a.dedupe === dedupe)) continue;
          if (!dryRun) {
            const alert = store.addAlert({
              workId: w.id, workTitle: w.title, kind: 'bbm',
              title: `${entry.title} #${entry.volume}`,
              volume: entry.volume, date: entry.date || (post.dateRange?.to || ''),
              sourceUrl: post.url, coverUrl: w.coverUrl || entry.cover || '',
              message: entry.distributed
                ? `New volume ${entry.volume} of "${w.title}" released (${entry.date || 'this week'}).`
                : `Volume ${entry.volume} of "${w.title}" announced this week but not distributed yet.`,
              dedupe,
            });
            created.push(alert);
          } else {
            created.push({ dedupe });
          }
        }
      }
    }
  }

  // JP volume checks via AniList for works with anilistId
  if ((source === 'jp' || source === 'both') && settings.alerts.includeJpReleases) {
    const withIds = works.filter((w) => w.anilistId);
    for (const w of withIds) {
      try {
        const media = await anilistGet(w.anilistId);
        if (!media || !media.volumes) continue;
        const max = maxOwnedVolume(w.id);
        if (media.volumes > max) {
          const dedupe = `anilist:${w.id}:${media.volumes}`;
          if (db.alerts.some((a) => a.dedupe === dedupe)) continue;
          if (!dryRun) {
            const alert = store.addAlert({
              workId: w.id, workTitle: w.title, kind: 'anilist',
              title: `${w.title} — ${media.volumes} volumes in Japan`,
              volume: media.volumes, date: '', sourceUrl: media.siteUrl || '',
              coverUrl: w.coverUrl || '',
              message: `"${w.title}" now has ${media.volumes} volumes in Japan. Your list goes up to ${max}.`,
              dedupe,
            });
            created.push(alert);
          } else {
            created.push({ dedupe });
          }
        }
      } catch (e) {
        console.warn('[alerts] anilist check failed for', w.id, e.message);
      }
    }
  }

  if (!dryRun && created.length) {
    store.setMeta({ lastAlertCheck: new Date().toISOString() });
    await emailAlerts(created);
  } else if (!dryRun) {
    store.setMeta({ lastAlertCheck: new Date().toISOString() });
  }
  return { created: created.length, alerts: created, posts: weekly.map((p) => ({ url: p.url, title: p.title, entries: p.entries.length })) };
}

// ---------- Email ----------------------------------------------------------

function smtpConfigured() {
  const s = store.getSettings().smtp;
  return !!(s.host && s.user && s.pass && s.to);
}

export async function testSmtp(patch = {}) {
  const current = store.getSettings().smtp;
  const s = { ...current, ...patch };
  if (!s.host || !s.user || !s.pass || !s.to) {
    return { ok: false, error: 'Fill host, user, password and recipient before testing.' };
  }
  const transporter = nodemailer.createTransport({
    host: s.host,
    port: Number(s.port) || 587,
    secure: s.secure === true || s.secure === 'true' || s.secure === 1 || s.secure === '1',
    auth: { user: s.user, pass: s.pass },
    tls: { rejectUnauthorized: false },
  });
  try {
    await transporter.sendMail({
      from: s.from || s.user,
      to: s.to,
      subject: '[Manga Portal] SMTP test',
      text: 'If you received this, your email settings work!',
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

export async function emailAlerts(alerts) {
  if (!alerts.length || !smtpConfigured()) return { sent: false };
  const s = store.getSettings().smtp;
  const transporter = nodemailer.createTransport({
    host: s.host,
    port: Number(s.port) || 587,
    secure: s.secure === true || s.secure === 'true' || s.secure === 1 || s.secure === '1',
    auth: { user: s.user, pass: s.pass },
    tls: { rejectUnauthorized: false },
  });
  const lines = alerts.map((a) => `- ${a.title}: ${a.message}`).join('\n');
  // use each collection's cover as the alert image when available
  const attachments = [];
  const rows = [];
  for (const a of alerts) {
    const work = a.workId ? store.getWork(a.workId) : null;
    const cover = (work && work.coverUrl) || a.coverUrl || '';
    let imgHtml = '';
    if (cover) {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 8000);
        const res = await fetch(cover, { signal: ctrl.signal, headers: { 'user-agent': 'MangaPortal/1.0' } });
        clearTimeout(t);
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > 200 && buf.length < 4 * 1024 * 1024) {
            const cid = 'cover-' + (a.id || Math.random().toString(36).slice(2));
            attachments.push({ filename: cid + '.jpg', content: buf, cid });
            imgHtml = `<img src="cid:${cid}" width="56" style="border-radius:8px;object-fit:cover;vertical-align:top;margin-right:12px" alt="">`;
          }
        }
      } catch {}
    }
    rows.push(`<tr><td style="padding:10px 0;border-bottom:1px solid #eee">${imgHtml}<div style="display:inline-block;vertical-align:top"><b style="color:#111">${escHtml(a.title)}</b><br><span style="color:#555;font-size:13px">${escHtml(a.message)}</span>${a.sourceUrl ? `<br><a href="${escHtml(a.sourceUrl)}" style="font-size:12px">source ↗</a>` : ''}</div></td></tr>`);
  }
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;color:#111">
      <h2 style="margin:0 0 4px">📚 New volume alerts</h2>
      <p style="color:#666;font-size:13px;margin:0 0 12px">New releases detected for your collection:</p>
      <table style="width:100%;border-collapse:collapse">${rows.join('')}</table>
      <p style="color:#999;font-size:12px;margin-top:14px">Open your Manga &amp; Books portal to update your list.</p>
    </div>`;
  try {
    await transporter.sendMail({
      from: s.from || s.user,
      to: s.to,
      subject: `[Manga Portal] ${alerts.length} new volume alert${alerts.length > 1 ? 's' : ''}`,
      text: `New releases detected for your collection:\n\n${lines}\n\nOpen your portal to update your list.`,
      html,
      attachments: attachments.length ? attachments : undefined,
    });
    return { sent: true };
  } catch (e) {
    console.warn('[alerts] email failed:', e.message);
    return { sent: false, error: e.message };
  }
}

// ---------- Scheduler ------------------------------------------------------

let timer = null;

export function startScheduler() {
  if (timer) return;
  timer = setInterval(() => {
    maybeRunScheduled();
  }, 10 * 60 * 1000);
  // initial check shortly after startup
  setTimeout(() => maybeRunScheduled(true), 45 * 1000);
  console.log('[alerts] scheduler started (checks every 10 min, fires once per day at the configured time)');
}

function maybeRunScheduled(isStartup = false) {
  const db = store.getDb();
  const s = db.settings.alerts;
  if (!s.enabled) return;
  const now = new Date();
  const [hh, mm] = String(s.checkTime || '09:00').split(':').map((x) => parseInt(x, 10) || 0);
  const target = new Date(now);
  target.setHours(hh, mm, 0, 0);
  const last = db.meta.lastAlertCheck ? new Date(db.meta.lastAlertCheck) : null;
  const ranToday = last && last.toDateString() === now.toDateString();
  const pastTarget = now.getTime() >= target.getTime();
  const stale = !last || (now.getTime() - last.getTime()) > 20 * 3600 * 1000;
  if (!ranToday && (pastTarget || (isStartup && stale))) {
    console.log('[alerts] running scheduled release check');
    checkReleases().catch((e) => console.error('[alerts] check failed:', e.message));
  }
}
