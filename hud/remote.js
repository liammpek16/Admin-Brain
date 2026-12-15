// Phone access for the HUD — a SECOND listener, separate from the desktop one.
//
// Design (see docs/PHONE.md):
// - The desktop HUD stays on 127.0.0.1:4173 with no sign-in, exactly as before.
// - The phone listener is ALSO bound to 127.0.0.1 (default port 4174), never to a network
//   interface. Tailscale `serve` is the only way in: it gives the PC a private HTTPS address that
//   only your own Tailscale devices can open, and forwards to this port.
// - Because Tailscale forwards from the PC itself, "came from 127.0.0.1" proves nothing here, so
//   every phone request needs a valid sign-in cookie, derived from a secret token kept in
//   hud/remote-token.local (git-ignored via `*.local`). No token file → no phone listener.
// - The phone can VIEW everything and EDIT goals. Running skills, the feature loop, launching
//   webapps, creating projects, editing project fields and deleting goals stay PC-only.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const TOKEN_FILE = process.env.ADMIN_BRAIN_REMOTE_TOKEN_FILE || path.join(__dirname, 'remote-token.local');
export const COOKIE = 'ab_session';
const COOKIE_MAX_AGE = 60 * 60 * 24 * 90; // 90 days, then sign in again

// What the phone may call. Everything else under /api/ is refused with 403.
export const REMOTE_ALLOWED = new Set([
  'GET /api/overview',
  'GET /api/trends',
  'GET /api/usage',
  'GET /api/cycles',
  'GET /api/goals',
  'GET /api/whoami',
  'GET /api/files',
  'GET /api/file',
  'POST /api/file',
  'GET /api/briefing/settings',
  'GET /api/briefing/today',
  'GET /api/briefing/listen',
  'POST /api/briefing/listen',
  'GET /api/briefing/audio',
  'POST /api/briefing/settings',
  'POST /api/project/add-goal',
  'POST /api/project/edit-goal',
  'POST /api/project/goal-description',
  'POST /api/project/goal-kind',
  'POST /api/project/goal-done',
  'POST /api/capture',
  'POST /api/project/reorder-goals',
]);

export function isAllowedRemote(method, pathname) {
  return REMOTE_ALLOWED.has(`${method} ${pathname}`);
}

// ---- token ----
export function generateToken() {
  return crypto.randomBytes(24).toString('base64url'); // 32 chars, ~192 bits
}

export function readToken(file = TOKEN_FILE) {
  try {
    const t = fs.readFileSync(file, 'utf8').trim();
    return t.length >= 20 ? t : null; // refuse short/empty tokens
  } catch { return null; }
}

// Create the token file if missing; returns { token, created }.
export function ensureToken(file = TOKEN_FILE) {
  const existing = readToken(file);
  if (existing) return { token: existing, created: false };
  const token = generateToken();
  fs.writeFileSync(file, token + '\n', { mode: 0o600 });
  return { token, created: true };
}

// The cookie never contains the token itself: an HMAC of it. Rotating the token signs out every device.
export function sessionValue(token) {
  return crypto.createHmac('sha256', token).update('admin-brain-session-v1').digest('base64url');
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a)), bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export function checkToken(candidate, token) {
  return !!token && typeof candidate === 'string' && safeEqual(candidate.trim(), token);
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function isSignedIn(req, token) {
  if (!token) return false;
  const v = parseCookies(req.headers.cookie)[COOKIE];
  return !!v && safeEqual(v, sessionValue(token));
}

export function sessionCookie(token) {
  return `${COOKIE}=${sessionValue(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${COOKIE_MAX_AGE}`;
}

// ---- pairing: a short code shown on the PC (as digits + QR), so the token is never typed ----
// 6 digits, valid 5 minutes, usable up to 3 times inside that window (Safari, then the home-screen
// app, which keeps its own cookies on iOS). A new code replaces the old one. Wrong codes count
// against the same login limiter as wrong tokens.
export function makePairing({ ttlMs = 5 * 60 * 1000, maxUses = 3, now = () => Date.now() } = {}) {
  let current = null; // { code, expires, uses }
  return {
    create() {
      const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
      current = { code, expires: now() + ttlMs, uses: 0 };
      return { code, expiresAt: current.expires };
    },
    consume(candidate) {
      const c = String(candidate || '').replace(/\D/g, '');
      if (!current || now() > current.expires || c.length !== 6 || !safeEqual(c, current.code)) return false;
      current.uses += 1;
      if (current.uses >= maxUses) current = null;
      return true;
    },
    active() { return !!current && now() <= current.expires; },
  };
}

// ---- brute-force guard: 5 wrong tokens in 15 min → sign-in locked for 15 min ----
export function makeLoginLimiter({ max = 5, windowMs = 15 * 60 * 1000, now = () => Date.now() } = {}) {
  let fails = [];
  let lockedUntil = 0;
  return {
    locked() { return now() < lockedUntil; },
    fail() {
      const t = now();
      fails = fails.filter((x) => t - x < windowMs);
      fails.push(t);
      if (fails.length >= max) { lockedUntil = t + windowMs; fails = []; }
    },
    reset() { fails = []; },
  };
}
