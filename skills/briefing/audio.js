// Briefing audio: turns Briefings/<date>-script.txt into Briefings/<date>-audio.wav with Kokoro TTS
// (Novak's engine and voice, bm_george), locally and for free. Cached per day: the audio is only
// made again when the script text changes (e.g. after the talking points are filled in).
//
// CLI:  node skills/briefing/audio.js [--date YYYY-MM-DD]   (writes the script, then the audio)

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isMain, vaultPath } from '../../adapters/obsidian/index.js';
import { writeScript, scriptPath } from './script.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const VOICE = process.env.ADMIN_BRAIN_TTS_VOICE || process.env.NOVAK_KOKORO_VOICE || 'bm_george';
export const SPEED = Number(process.env.ADMIN_BRAIN_TTS_SPEED || process.env.NOVAK_TTS_SPEED || 1.0);

export const audioPath = (vaultRoot, date) => path.join(vaultRoot, 'Briefings', `${date}-audio.wav`);
const metaPath = (vaultRoot, date) => path.join(vaultRoot, 'Briefings', `${date}-audio.json`);
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const novakDir = () => process.env.ADMIN_BRAIN_NOVAK_DIR || path.resolve(ROOT, '..', 'voice-claude');
export function ttsPython() {
  if (process.env.ADMIN_BRAIN_TTS_PYTHON) return process.env.ADMIN_BRAIN_TTS_PYTHON;
  const win = path.join(novakDir(), '.venv', 'Scripts', 'python.exe');
  return fs.existsSync(win) ? win : path.join(novakDir(), '.venv', 'bin', 'python');
}

const hash = (text) => crypto.createHash('sha1').update(`${VOICE}|${SPEED}|${text}`).digest('hex');

/** Is there audio for exactly this script? */
export function cached(vaultRoot, date, text) {
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath(vaultRoot, date), 'utf8'));
    return meta.hash === hash(text) && fs.existsSync(audioPath(vaultRoot, date));
  } catch {
    return false;
  }
}

/** Default synthesizer: Novak's Kokoro through tools/kokoro_tts.py. Resolves when the WAV is written. */
export function kokoroSynth(text, outFile) {
  return new Promise((resolve, reject) => {
    const py = ttsPython();
    if (!fs.existsSync(py)) return reject(new Error(`Novak's Python not found at ${py} (set ADMIN_BRAIN_TTS_PYTHON).`));
    const child = spawn(py, [path.join(ROOT, 'tools', 'kokoro_tts.py'), '--novak', novakDir(), '--out', outFile, '--voice', VOICE, '--speed', String(SPEED)], {
      windowsHide: true,
    });
    let err = '';
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Kokoro TTS failed (exit ${code}): ${err.trim().split('\n').slice(-3).join(' | ')}`))));
    child.stdin.end(text, 'utf8');
  });
}

/**
 * Make sure today's (or `date`'s) script and audio exist. Rebuilds the script from the briefing each
 * time (cheap), then synthesizes only when the script changed. Returns { file, cached, seconds? }.
 */
export async function ensureAudio(vaultRoot, date, { synth = kokoroSynth } = {}) {
  if (!DATE_RE.test(date)) throw new Error('bad date');
  const text = fs.readFileSync(writeScript(vaultRoot, date), 'utf8');
  const file = audioPath(vaultRoot, date);
  if (cached(vaultRoot, date, text)) return { file, cached: true };
  const tmp = `${file}.part`;
  const t0 = Date.now();
  try {
    await synth(text, tmp);
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  fs.writeFileSync(metaPath(vaultRoot, date), JSON.stringify({ hash: hash(text), voice: VOICE, made: new Date().toISOString() }), 'utf8');
  return { file, cached: false, seconds: Math.round((Date.now() - t0) / 1000) };
}

// ---- jobs for the HUD: one synthesis per date at a time; the page polls the state ----
const jobs = new Map(); // date -> { state: 'working'|'ready'|'error', error?, promise }

/** Start (or join) the audio job for a date. Returns its current state right away. */
export function startAudioJob(vaultRoot, date, opts) {
  const cur = jobs.get(date);
  if (cur && cur.state === 'working') return audioStatus(vaultRoot, date);
  // Fast path: rebuild the script (cheap, synchronous) and answer "ready" at once when it is cached.
  try {
    const text = fs.readFileSync(writeScript(vaultRoot, date), 'utf8');
    if (cached(vaultRoot, date, text)) { jobs.delete(date); return { state: 'ready' }; }
  } catch (e) {
    return { state: 'error', error: e.message };
  }
  const job = { state: 'working' };
  job.promise = ensureAudio(vaultRoot, date, opts).then(
    () => { job.state = 'ready'; },
    (e) => { job.state = 'error'; job.error = e.message; }
  );
  jobs.set(date, job);
  return audioStatus(vaultRoot, date);
}

/** { state: 'none'|'working'|'ready'|'error', error? } for a date. */
export function audioStatus(vaultRoot, date) {
  const job = jobs.get(date);
  if (job?.state === 'working') return { state: 'working' };
  if (job?.state === 'error') return { state: 'error', error: job.error };
  let text = null;
  try { text = fs.readFileSync(scriptPath(vaultRoot, date), 'utf8'); } catch {}
  if (text != null && cached(vaultRoot, date, text)) return { state: 'ready' };
  return { state: 'none' };
}

/** Test hook: wait for a date's job to settle. */
export const _jobPromise = (date) => jobs.get(date)?.promise;

if (isMain(import.meta.url)) {
  const i = process.argv.indexOf('--date');
  const { localDate } = await import('./briefing.js');
  const date = i > 0 ? process.argv[i + 1] : localDate(new Date());
  try {
    const r = await ensureAudio(vaultPath(), date);
    console.log(r.cached ? `Audio already up to date -> ${r.file}` : `Wrote audio in ${r.seconds}s -> ${r.file}`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
