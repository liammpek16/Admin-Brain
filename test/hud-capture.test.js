import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateCapture, writeCapture, bearerOf, isCaptureAuthed, rotateCaptureToken, readCaptureToken } from '../hud/capture.js';
import { sessionValue, COOKIE } from '../hud/remote.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ab-capture-'));

test('validateCapture: trims, defaults, limits', () => {
  assert.deepEqual(validateCapture({ text: '  call Sam  ' }).value, { text: 'call Sam', urgency: 'normal', source: 'iphone' });
  assert.equal(validateCapture({ text: '   ' }).ok, false);
  assert.equal(validateCapture({}).ok, false);
  assert.equal(validateCapture({ text: 'x'.repeat(4001) }).ok, false);
  assert.equal(validateCapture({ text: 'x', urgency: 'urgent' }).ok, false);
  assert.equal(validateCapture({ text: 'x', urgency: 'HIGH' }).value.urgency, 'high');
  assert.equal(validateCapture({ text: 'x', source: '../../evil' }).value.source, 'evil');
});

test('writeCapture: inbox frontmatter, safe unique names inside Inbox', () => {
  const v = tmpdir();
  const now = new Date(2026, 11, 15, 9, 5, 7);
  const a = writeCapture(v, { text: 'Ask Emma about ../next round?', urgency: 'high', source: 'iphone' }, now);
  const b = writeCapture(v, { text: 'Ask Emma about ../next round?', urgency: 'high', source: 'iphone' }, now);
  assert.equal(a.name, '2026-12-15-090507-ask-emma-about-next-round.md');
  assert.equal(b.name, '2026-12-15-090507-ask-emma-about-next-round-2.md');
  for (const f of [a.file, b.file]) assert.equal(path.dirname(f), path.join(v, 'Inbox'));
  const body = fs.readFileSync(a.file, 'utf8');
  assert.match(body, /^---\ntype: inbox\nstatus: open\nurgency: high\nsource: "iphone"\ncaptured: '2026-12-15T09:05'\n---\n\nAsk Emma about \.\.\/next round\?\n$/);
});

test('bearer token only counts on POST /api/capture', () => {
  const f = path.join(tmpdir(), 'capture-token.local');
  const t = rotateCaptureToken(f);
  assert.equal(readCaptureToken(f), t);
  const req = (method, auth) => ({ method, headers: { authorization: auth } });
  assert.equal(bearerOf(req('POST', `Bearer ${t}`)), t);
  assert.equal(isCaptureAuthed(req('POST', `Bearer ${t}`), '/api/capture', t), true);
  assert.equal(isCaptureAuthed(req('POST', `Bearer ${t}`), '/api/goals', t), false);
  assert.equal(isCaptureAuthed(req('GET', `Bearer ${t}`), '/api/capture', t), false);
  assert.equal(isCaptureAuthed(req('POST', 'Bearer nope-nope-nope-nope-nope'), '/api/capture', t), false);
  assert.equal(isCaptureAuthed(req('POST', `Bearer ${t}`), '/api/capture', null), false);
});

test('live HUD: capture token opens /api/capture on the phone listener and nothing else', async (t) => {
  const dir = tmpdir();
  const vault = path.join(dir, 'vault');
  fs.mkdirSync(vault);
  const remoteFile = path.join(dir, 'remote-token.local');
  const captureFile = path.join(dir, 'capture-token.local');
  const remoteToken = 'r'.repeat(32);
  fs.writeFileSync(remoteFile, remoteToken);
  const captureToken = rotateCaptureToken(captureFile);
  const port = 4300 + Math.floor(Math.random() * 500);
  const child = spawn(process.execPath, ['hud/server.js'], {
    cwd: ROOT, stdio: 'pipe',
    env: { ...process.env, ADMIN_BRAIN_VAULT: vault, ADMIN_BRAIN_HUD_PORT: String(port), ADMIN_BRAIN_REMOTE_PORT: String(port + 1),
      ADMIN_BRAIN_REMOTE_TOKEN_FILE: remoteFile, ADMIN_BRAIN_CAPTURE_TOKEN_FILE: captureFile, ADMIN_BRAIN_PHONE_HOST: 'pc.example.ts.net' },
  });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    let out = '';
    const on = (d) => { out += d; if (out.includes('Phone access') && out.includes('HUD')) resolve(); };
    child.stdout.on('data', on);
    child.stderr.on('data', (d) => { out += d; });
    child.on('exit', () => reject(new Error(`server exited: ${out}`)));
    setTimeout(() => reject(new Error(`server did not start: ${out}`)), 8000);
  });
  const phone = `http://127.0.0.1:${port + 1}`;
  const post = (url, body, headers = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const bearer = { authorization: `Bearer ${captureToken}` };
  const inbox = () => (fs.existsSync(path.join(vault, 'Inbox')) ? fs.readdirSync(path.join(vault, 'Inbox')) : []);

  // no auth / wrong token
  assert.equal((await post(`${phone}/api/capture`, { text: 'hi' })).status, 401);
  assert.equal((await post(`${phone}/api/capture`, { text: 'hi' }, { authorization: 'Bearer wrong-wrong-wrong-wrong-wrong' })).status, 401);
  assert.equal(inbox().length, 0);
  // capture token works and writes a note
  let r = await post(`${phone}/api/capture`, { text: 'Buy a birthday gift for Dad', urgency: 'high' }, bearer);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).ok, true);
  assert.equal(inbox().length, 1);
  // bad body
  assert.equal((await post(`${phone}/api/capture`, { text: '' }, bearer)).status, 400);
  // the capture token opens nothing else, read or write
  for (const [m, p] of [['GET', '/api/goals'], ['GET', '/api/overview'], ['GET', '/api/files'], ['POST', '/api/project/add-goal'], ['POST', '/api/capture-token']]) {
    const res = await fetch(`${phone}${p}`, { method: m, headers: { ...bearer, 'content-type': 'application/json' }, body: m === 'POST' ? '{}' : undefined });
    assert.ok([401, 403].includes(res.status), `${m} ${p} gave ${res.status}`);
  }
  // the signed-in phone cookie also works for capture
  r = await post(`${phone}/api/capture`, { text: 'From the HUD app' }, { cookie: `${COOKIE}=${sessionValue(remoteToken)}` });
  assert.equal(r.status, 200);
  assert.equal(inbox().length, 2);
  // a token can't be minted from the phone, even signed in
  r = await post(`${phone}/api/capture-token`, {}, { cookie: `${COOKIE}=${sessionValue(remoteToken)}` });
  assert.equal(r.status, 403);
  // desktop mints a token and returns the phone URL; the old token stops working
  const mint = await (await fetch(`http://127.0.0.1:${port}/api/capture-token`, { method: 'POST' })).json();
  assert.equal(mint.url, 'https://pc.example.ts.net/api/capture');
  assert.notEqual(mint.token, captureToken);
  assert.equal((await post(`${phone}/api/capture`, { text: 'old token' }, bearer)).status, 401);
  assert.equal((await post(`${phone}/api/capture`, { text: 'new token' }, { authorization: `Bearer ${mint.token}` })).status, 200);
});
