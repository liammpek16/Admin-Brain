// Capture inbox — "thought → vault in seconds" from the iPhone (see docs/CAPTURE.md).
//
// POST /api/capture { text, urgency?, source? } writes one note to vault/Inbox (type: inbox,
// status: open). From the phone (through Tailscale) it needs either the signed-in phone cookie or
// a CAPTURE token sent as `Authorization: Bearer <token>`. The capture token is its own secret
// (hud/capture-token.local, git-ignored via `*.local`) and is accepted on this ONE route only, so
// a Shortcut that leaks it can add notes but never read the vault or touch anything else.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateToken, readToken, checkToken } from './remote.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const CAPTURE_TOKEN_FILE = process.env.ADMIN_BRAIN_CAPTURE_TOKEN_FILE || path.join(__dirname, 'capture-token.local');
export const CAPTURE_PATH = '/api/capture';
export const MAX_TEXT = 4000;
const URGENCY = ['normal', 'high'];

export const readCaptureToken = (file = CAPTURE_TOKEN_FILE) => readToken(file);

/** Create a new capture token, replacing any old one (the old Shortcut stops working). */
export function rotateCaptureToken(file = CAPTURE_TOKEN_FILE) {
  const token = generateToken();
  fs.writeFileSync(file, token + '\n', { mode: 0o600 });
  return token;
}

/** The token from an `Authorization: Bearer …` header, or null. */
export function bearerOf(req) {
  const m = String((req.headers && req.headers.authorization) || '').match(/^Bearer\s+(\S+)\s*$/i);
  return m ? m[1] : null;
}

/** Does this request carry a valid capture token, and is it for the capture route? */
export function isCaptureAuthed(req, pathname, token = readCaptureToken()) {
  if (req.method !== 'POST' || pathname !== CAPTURE_PATH) return false;
  const b = bearerOf(req);
  return !!b && checkToken(b, token);
}

/** Validate a capture body. Returns { ok, value?: {text, urgency, source}, error? }. */
export function validateCapture(body) {
  const b = body && typeof body === 'object' ? body : {};
  const text = typeof b.text === 'string' ? b.text.replace(/\r\n?/g, '\n').trim() : '';
  if (!text) return { ok: false, error: 'text is empty' };
  if (text.length > MAX_TEXT) return { ok: false, error: `text is longer than ${MAX_TEXT} characters` };
  const urgency = String(b.urgency || 'normal').toLowerCase();
  if (!URGENCY.includes(urgency)) return { ok: false, error: 'urgency must be normal or high' };
  const source = String(b.source || 'iphone').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24) || 'iphone';
  return { ok: true, value: { text, urgency, source } };
}

const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
const localIso = (d) => `${stamp(d).slice(0, 10)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const slugOf = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'capture';
const yamlStr = (s) => JSON.stringify(s); // JSON strings are valid YAML scalars

/**
 * Write one capture as vault/Inbox/<YYYY-MM-DD-HHmmss>-<slug>.md. The name is built only from the
 * time and a [a-z0-9-] slug, so it can't leave Inbox; an existing name gets -2, -3… Never overwrites.
 */
export function writeCapture(vault, { text, urgency, source }, now = new Date()) {
  const dir = path.join(vault, 'Inbox');
  fs.mkdirSync(dir, { recursive: true });
  const base = `${stamp(now)}-${slugOf(text)}`;
  const fm = ['---', 'type: inbox', 'status: open', `urgency: ${urgency}`, `source: ${yamlStr(source)}`,
    `captured: '${localIso(now)}'`, '---', '', text, ''].join('\n');
  for (let i = 1; i < 100; i++) {
    const name = i === 1 ? `${base}.md` : `${base}-${i}.md`;
    const file = path.join(dir, name);
    try {
      fs.writeFileSync(file, fm, { encoding: 'utf8', flag: 'wx' }); // wx: fail if it exists
      return { file, name };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
  const file = path.join(dir, `${base}-${crypto.randomBytes(4).toString('hex')}.md`);
  fs.writeFileSync(file, fm, { encoding: 'utf8', flag: 'wx' });
  return { file, name: path.basename(file) };
}
