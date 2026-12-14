// HUD side of the daily briefing: pick the briefing to show, render it, and stream its audio.
// Only dates matching YYYY-MM-DD reach the filesystem; every path is built here, never from the client.

import fs from 'node:fs';
import path from 'node:path';
import matter from 'gray-matter';
import { renderBriefingHtml } from '../skills/briefing/render.js';
import { audioStatus, audioPath, DATE_RE } from '../skills/briefing/audio.js';

const NOTE_RE = /^(\d{4}-\d{2}-\d{2})\.md$/;

/** Today's briefing date if it exists, else the newest one on or before today, else null. */
export function latestBriefingDate(vaultRoot, today) {
  const dir = path.join(vaultRoot, 'Briefings');
  if (!fs.existsSync(dir)) return null;
  const dates = fs.readdirSync(dir).map((f) => (f.match(NOTE_RE) || [])[1]).filter((d) => d && d <= today).sort();
  return dates.length ? dates[dates.length - 1] : null;
}

/** What the BRIEFING panel shows: rendered note + audio state. */
export function briefingView(vaultRoot, today) {
  const date = latestBriefingDate(vaultRoot, today);
  if (!date) return { date: null, html: '', audio: { state: 'none' } };
  const { data, content } = matter(fs.readFileSync(path.join(vaultRoot, 'Briefings', `${date}.md`), 'utf8'));
  const listenable = fs.existsSync(path.join(vaultRoot, 'Briefings', `${date}.json`));
  return {
    date,
    isToday: date === today,
    generated: data.generated || null,
    // The title line repeats what the panel header already says.
    html: renderBriefingHtml(content.replace(/^\s*# .*\n/, '')),
    listenable,
    audio: audioStatus(vaultRoot, date),
  };
}

/** Stream a day's WAV with HTTP Range support (Safari/iOS needs it to play and seek). */
export function sendBriefingAudio(req, res, vaultRoot, date) {
  if (!DATE_RE.test(String(date || ''))) { res.writeHead(400); return res.end('bad date'); }
  const file = audioPath(vaultRoot, date);
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end('no audio yet'); }
  const size = fs.statSync(file).size;
  const headers = { 'content-type': 'audio/wav', 'accept-ranges': 'bytes', 'cache-control': 'no-cache' };
  const m = String(req.headers.range || '').match(/^bytes=(\d*)-(\d*)$/);
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    end = Math.min(end, size - 1);
    if (start > end || start >= size) {
      res.writeHead(416, { 'content-range': `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'content-length': size });
  return fs.createReadStream(file).pipe(res);
}
