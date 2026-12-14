import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  REMOTE_ALLOWED, isAllowedRemote, generateToken, readToken, ensureToken, sessionValue,
  checkToken, parseCookies, isSignedIn, sessionCookie, makeLoginLimiter, COOKIE,
} from '../hud/remote.js';

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ab-remote-')), 'token.local');

test('phone allowlist: view + goal edits only', () => {
  for (const ok of ['GET /api/overview', 'GET /api/goals', 'POST /api/project/add-goal', 'POST /api/project/reorder-goals',
    'GET /api/briefing/settings', 'POST /api/briefing/settings'])
    assert.ok(REMOTE_ALLOWED.has(ok), ok);
  for (const [m, p] of [['POST', '/api/run/brief'], ['POST', '/api/run/briefing'], ['POST', '/api/loop/run'], ['POST', '/api/loop/select-goal'],
    ['POST', '/api/cycle/approve'], ['POST', '/api/project/webapp'], ['POST', '/api/project/create'],
    ['POST', '/api/project/update'], ['POST', '/api/project/delete-goal'], ['GET', '/api/project/add-goal']])
    assert.equal(isAllowedRemote(m, p), false, `${m} ${p}`);
});

test('token: generated tokens are long and random; short/missing files are refused', () => {
  const a = generateToken(), b = generateToken();
  assert.ok(a.length >= 30 && a !== b);
  const f = tmp();
  assert.equal(readToken(f), null);
  fs.writeFileSync(f, 'short');
  assert.equal(readToken(f), null);
});

test('ensureToken creates once, then reuses', () => {
  const f = tmp();
  const first = ensureToken(f);
  assert.equal(first.created, true);
  const again = ensureToken(f);
  assert.equal(again.created, false);
  assert.equal(again.token, first.token);
});

test('checkToken: exact match only', () => {
  const t = generateToken();
  assert.equal(checkToken(t, t), true);
  assert.equal(checkToken(` ${t}\n`, t), true); // pasted with whitespace
  assert.equal(checkToken(t.slice(0, -1), t), false);
  assert.equal(checkToken('', t), false);
  assert.equal(checkToken(t, null), false);
  assert.equal(checkToken(undefined, t), false);
});

test('session cookie: carries an HMAC, not the token; rotating the token invalidates it', () => {
  const t = generateToken();
  const c = sessionCookie(t);
  assert.ok(!c.includes(t));
  assert.match(c, /HttpOnly/); assert.match(c, /Secure/); assert.match(c, /SameSite=Strict/);
  const req = { headers: { cookie: `other=1; ${COOKIE}=${sessionValue(t)}` } };
  assert.equal(isSignedIn(req, t), true);
  assert.equal(isSignedIn(req, generateToken()), false);
  assert.equal(isSignedIn({ headers: {} }, t), false);
  assert.equal(isSignedIn({ headers: { cookie: `${COOKIE}=${t}` } }, t), false); // raw token is not a session
  assert.deepEqual(parseCookies('a=1; b=x%20y'), { a: '1', b: 'x y' });
});

test('login limiter: locks after 5 failures, unlocks after the window', () => {
  let now = 0;
  const lim = makeLoginLimiter({ max: 5, windowMs: 1000, now: () => now });
  for (let i = 0; i < 4; i++) lim.fail();
  assert.equal(lim.locked(), false);
  lim.fail();
  assert.equal(lim.locked(), true);
  now = 1001;
  assert.equal(lim.locked(), false);
});

test('pairing: 6 digits, expires, max 3 uses, replaced by a new code, never in the phone allowlist', async () => {
  const { makePairing } = await import('../hud/remote.js');
  let now = 0;
  const p = makePairing({ ttlMs: 1000, maxUses: 3, now: () => now });
  assert.equal(p.consume('000000'), false); // nothing issued yet
  const { code } = p.create();
  assert.match(code, /^\d{6}$/);
  assert.equal(p.consume('12345'), false);
  assert.equal(p.consume(`${code.slice(0, 3)} ${code.slice(3)}`), true); // spaces tolerated
  assert.equal(p.consume(code), true);
  assert.equal(p.consume(code), true);
  assert.equal(p.consume(code), false); // 4th use refused
  const second = p.create().code;
  now = 1001;
  assert.equal(p.consume(second), false); // expired
  const a = p.create().code; const b = p.create().code;
  if (a !== b) assert.equal(p.consume(a), false); // the newer code replaces the older one
  assert.equal(isAllowedRemote('POST', '/api/pair'), false);
});
