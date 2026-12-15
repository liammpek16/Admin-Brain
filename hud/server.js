// Admin Brain HUD — tiny local gap-filler over the vault. Zero new deps (Node http).
// Reuses the existing skills for synthesis and SPAWNS them for the action deck.
// Bound to 127.0.0.1 only; runnable skills are a fixed allowlist (no arbitrary commands).
// A second 127.0.0.1 listener serves the phone through Tailscale, behind a token (hud/remote.js).

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

import { getProjects, healthCounts, needsAttention, getSessions, sessionsWithin, updateProjectField, createProject, projectGoals, setProjectNext, addProjectGoal, reorderProjectGoals, deleteProjectGoal, setProjectGoalKind, editProjectGoal, setProjectGoalDescription, setProjectGoalDone, today } from '../skills/vault/vault.js';
import { openInbox, focusToday, summaryParagraph } from '../skills/inbox/inbox.js';
import { trend } from '../skills/trends/trends.js';
import { normalizeUsage, readUsageResets } from '../skills/usage/usage.js';
import { readFolder, readNote, upsertNote, vaultPath } from '../adapters/obsidian/index.js';
import { readToken, ensureToken, checkToken, isSignedIn, sessionCookie, isAllowedRemote, makeLoginLimiter, makePairing, COOKIE } from './remote.js';
import QRCode from 'qrcode';
import { FOLDERS, listFiles, readFile, saveFile, FilesError } from './files.js';
import { SECTIONS as BRIEFING_SECTIONS, readSettings as readBriefingSettings, setSection as setBriefingSection } from '../skills/briefing/settings.js';
import { briefingView, sendBriefingAudio } from './briefing.js';
import { startAudioJob, audioStatus, DATE_RE } from '../skills/briefing/audio.js';
import { localDate } from '../skills/briefing/briefing.js';
import { execFile } from 'node:child_process';
import { CAPTURE_PATH, bearerOf, isCaptureAuthed, validateCapture, writeCapture, rotateCaptureToken } from './capture.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(__dirname, 'public');
const HOST = '127.0.0.1';
const PORT = Number(process.env.ADMIN_BRAIN_HUD_PORT) || 4173;
const REMOTE_PORT = Number(process.env.ADMIN_BRAIN_REMOTE_PORT) || 4174;

// Fixed allowlist — the ONLY things the deck can execute.
const RUNNABLE = {
  select: 'skills/select/select.js',
  metrics: 'skills/metrics/metrics.js',
  inbox: 'skills/inbox/inbox.js',
  brief: 'brief.js',
  briefing: 'skills/briefing/briefing.js',
};

const MIME = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2',
};

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => resolve(b));
  });
}

async function overview() {
  const projects = await getProjects();
  const inbox = openInbox();
  const count = (s) => projects.filter((p) => p.status === s).length;
  return {
    generated: new Date().toISOString().slice(0, 16).replace('T', ' '),
    date: today(),
    counts: {
      total: projects.length,
      active: count('active'),
      planned: count('planned'),
      blocked: count('blocked'),
      done: count('done'),
    },
    health: healthCounts(projects),
    summary: summaryParagraph(projects, inbox),
    focus: focusToday(projects, inbox),
    attention: needsAttention(projects),
    projects: projects.map((p) => ({
      name: p.name, status: p.status, health: p.health, priority: p.priority,
      next: p.next, daysSince: p.daysSince, activitySource: p.activitySource,
      milestones: p.milestones, progress: p.progress, webappUrl: p.webappUrl,
    })),
    sessionsThisWeek: sessionsWithin(7).length,
    recentSessions: getSessions().slice(0, 5).map((s) => ({ date: s.date, project: s.project, player: s.player, daysAgo: s.daysAgo })),
  };
}

function trendSeries(metric) {
  const series = readFolder('Metrics', 'metric-snapshot')
    .map((n) => ({ date: n.data.date, value: Number((n.data.metrics || {})[metric]) }))
    .filter((s) => s.date && Number.isFinite(s.value))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { metric, series, trend: trend(metric) };
}

// Spawn a project script with fixed args (never a shell). Returns {ok, code, output}.
function runNode(rel, args = []) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, rel), ...args], { cwd: ROOT, env: process.env });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => resolve({ ok: code === 0, code, output: out.trim() }));
    child.on('error', (err) => resolve({ ok: false, output: String(err) }));
  });
}

function runSkill(name) {
  const rel = RUNNABLE[name];
  if (!rel) return Promise.resolve({ ok: false, output: `Unknown skill: ${name}` });
  return runNode(rel);
}

// ---- Feature loop (Plan 2) ----
// The deterministic stage scripts the deck may drive. The reasoning-heavy work inside REFINE/
// IMPLEMENT/VERIFY is done by Claude Code (the orchestrator) — the HUD runs the scaffolding and
// owns the human gates, so the server itself stays $0 / no-LLM.
const LOOP_STAGES = {
  select: 'skills/select/select.js',
  refine: 'skills/refine/refine.js',
  implement: 'skills/implement/implement.js',
  verify: 'skills/verify/verify.js',
};
const STAGE_ORDER = ['select', 'refine', 'implement', 'verify', 'review'];
const CYCLE_DONE = new Set(['done', 'abandoned']);

// Given a cycle's frontmatter, describe the single next action and who owns it.
// kind: 'approve' (human gate) | 'run:<stage>' (deck button) | 'claude' (hand to orchestrator) | 'done'
function cycleNextAction(d) {
  const stage = d.stage, status = String(d.status || '');
  if (CYCLE_DONE.has(status)) return { kind: 'done', owner: 'you', label: 'Complete - review & merge the PR' };
  if (stage === 'select' && status === 'awaiting-approval') return { kind: 'approve', owner: 'you', label: 'Approve -> start REFINE' };
  if (stage === 'select' && status === 'approved') return { kind: 'run:refine', owner: 'hud', label: 'Run REFINE (assemble brief)' };
  if (stage === 'refine' && status === 'refining') return { kind: 'claude', owner: 'claude', label: 'Claude fills the council + spec, then Approve' };
  if (stage === 'refine' && status === 'awaiting-approval') return { kind: 'approve', owner: 'you', label: 'Approve spec -> IMPLEMENT' };
  if (stage === 'refine' && status === 'approved') return { kind: 'run:implement', owner: 'hud', label: 'Run IMPLEMENT (create branch)' };
  if (stage === 'implement' && status === 'active') return { kind: 'claude', owner: 'claude', label: 'Claude implements on the branch, then Run VERIFY' };
  if (stage === 'implement' && status === 'approved') return { kind: 'run:verify', owner: 'hud', label: 'Run VERIFY (scaffold report)' };
  if (stage === 'verify' && status === 'verifying') return { kind: 'claude', owner: 'claude', label: 'Claude runs the adversarial pass, then mark done' };
  return { kind: 'claude', owner: 'claude', label: `Continue (${stage}/${status})` };
}

// Human gates: approve the SELECT proposal, or the refined spec (refine, before implement).
function canApprove(d) {
  const s = String(d.status || '');
  return (d.stage === 'select' && s === 'awaiting-approval') ||
         (d.stage === 'refine' && (s === 'refining' || s === 'awaiting-approval'));
}

function listCycles() {
  const dir = path.join(vaultPath(), 'Cycles');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')) : [];
  const cycles = files.map((f) => {
    const d = readNote(path.join(dir, f)).data;
    return {
      base: f.replace(/\.md$/, ''),
      project: d.project || '', task: d.task || '', stage: d.stage || '', status: String(d.status || ''),
      branch: d.branch || '', report: d.report || '', started: d.started || '',
      done: CYCLE_DONE.has(String(d.status)),
      next: cycleNextAction(d), canApprove: canApprove(d),
    };
  }).sort((a, b) => b.base.localeCompare(a.base));
  const active = cycles.filter((c) => !c.done);
  return { cycles, active, stageOrder: STAGE_ORDER };
}

// Run one loop stage for a project, composing the correct CLI args per stage.
async function runLoopStage(stage, project) {
  const rel = LOOP_STAGES[stage];
  if (!rel) return { ok: false, output: `Unknown stage: ${stage}` };
  if (stage === 'select') return runNode(rel, project ? ['--project', project] : []);
  if (!project) return { ok: false, output: `${stage} requires a project.` };
  if (stage === 'refine' || stage === 'verify') return runNode(rel, ['--project', project]);
  if (stage === 'implement') {
    const proj = (await getProjects()).find((p) => p.name === project);
    if (!proj) return { ok: false, output: `Project not found: ${project}` };
    if (!proj.localPath) return { ok: false, output: `No local_path set on "${project}". Add local_path to its project note so IMPLEMENT knows where the clone is.` };
    return runNode(rel, ['--project', project, '--path', proj.localPath, '--base', 'main']);
  }
  return { ok: false, output: `Unhandled stage: ${stage}` };
}

// Human gate: flip a cycle's status to 'approved' (only from a legit pending-approval state).
function approveCycle(base) {
  if (!base || /[\\/]/.test(base)) return { ok: false, output: 'Bad cycle id.' };
  const file = path.join(vaultPath(), 'Cycles', `${base}.md`);
  if (!fs.existsSync(file)) return { ok: false, output: 'Cycle not found.' };
  const note = readNote(file);
  if (!canApprove(note.data)) return { ok: false, output: `Cannot approve from ${note.data.stage}/${note.data.status}.` };
  upsertNote('Cycles', base, { ...note.data, status: 'approved' }, note.body);
  return { ok: true, output: `Approved "${note.data.task}" -> ${note.data.stage === 'select' ? 'ready to REFINE' : 'ready to IMPLEMENT'}.` };
}

// Projects that already have an OPEN cycle → project -> { task, stage, status }. "Open" = any
// cycle that isn't done/abandoned, INCLUDING an unapproved select-stage proposal. Broader than
// select.js's past-select guard on purpose: for the manual goals board this stops a project from
// accumulating duplicate proposals (running a 2nd goal before approving the 1st).
function projectsWithOpenCycle() {
  const dir = path.join(vaultPath(), 'Cycles');
  const map = new Map();
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!f.endsWith('.md')) continue;
    const d = readNote(path.join(dir, f)).data;
    if (d.type === 'cycle' && !CYCLE_DONE.has(String(d.status)) && !map.has(d.project)) {
      map.set(d.project, { task: d.task || '', stage: d.stage || '', status: String(d.status || '') });
    }
  }
  return map;
}

// ---- Goals board (manual loop entry point) ----
// Every project's roadmap goals + whether a Run is currently possible.
async function goalsBoard() {
  const projects = await getProjects();
  const open = projectsWithOpenCycle();
  return projects.map((p) => ({
    name: p.name,
    status: p.status,
    hasOpenCycle: open.has(p.name),
    goals: projectGoals(p.name),
  }));
}

// Manually run a specific roadmap goal through the loop: validate it, set the project's `next`,
// then open a cycle via the deterministic `select --project`. The alternative to auto-ranking.
async function selectGoal(project, goal) {
  if (!project || !goal) return { ok: false, output: 'project and goal are required.' };
  const goals = projectGoals(project);
  if (!goals.length) return { ok: false, output: `No roadmap goals found for "${project}".` };
  const match = goals.find((g) => g.text === goal);
  if (!match) return { ok: false, output: `"${goal}" is not a roadmap goal of ${project}.` };
  if (match.done) return { ok: false, output: `That goal is already marked done.` };
  const open = projectsWithOpenCycle().get(project);
  if (open) return { ok: false, output: `${project} already has an open cycle: "${open.task}" (${open.stage}/${open.status}). Finish or abandon it first.` };
  if (!setProjectNext(project, goal)) return { ok: false, output: `Project note not found: ${project}` };
  const r = await runNode(LOOP_STAGES.select, ['--project', project]);
  return { ok: r.ok, output: r.output };
}

// ---- Project webapp launcher ----
// Probe a URL: resolve true if the server answers at all (any HTTP status), false on error/timeout.
function probeUrl(u, timeoutMs = 1500) {
  return new Promise((resolve) => {
    let parsed;
    try { parsed = new URL(u); } catch { return resolve(false); }
    const mod = parsed.protocol === 'https:' ? https : http;
    const req = mod.get(u, { timeout: timeoutMs }, (res) => { res.resume(); resolve(true); });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

// "Open the server": ensure a project's webapp is up (launch its note-declared command if not,
// then wait for it to answer), and hand back the URL for the browser to open. The command is read
// ONLY from the project note — the request carries just `project`. Spawned detached on 127.0.0.1.
async function launchWebapp(project) {
  const proj = (await getProjects()).find((p) => p.name === project);
  if (!proj) return { ok: false, output: `Project not found: ${project}` };
  if (!proj.webappUrl) return { ok: false, output: `No webapp configured for "${project}".` };
  const url = proj.webappUrl;

  if (await probeUrl(url)) return { ok: true, url, already: true, output: `${project} webapp already running — opening ${url}` };
  if (!proj.webappCmd) return { ok: true, url, already: false, output: `Opening ${url} (no launch command configured).` };

  try {
    const child = spawn(proj.webappCmd, {
      cwd: proj.webappCwd || proj.localPath || undefined,
      shell: true, detached: true, stdio: 'ignore', windowsHide: true,
    });
    child.unref();
  } catch (e) {
    return { ok: false, url, output: `Failed to launch ${project} webapp: ${(e && e.message) || e}` };
  }

  for (let i = 0; i < 40; i++) { // poll up to ~20s for the server to come up
    await new Promise((r) => setTimeout(r, 500));
    if (await probeUrl(url)) return { ok: true, url, started: true, output: `Started ${project} webapp at ${url}` };
  }
  return { ok: false, url, output: `Launched ${project} webapp, but ${url} isn't responding yet — it may still be starting (check the terminal).` };
}

function serveStatic(req, res) {
  let rel = req.url.split('?')[0];
  if (rel === '/') rel = '/index.html';
  const file = path.join(PUBLIC, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file)) {
    res.writeHead(404);
    return res.end('Not found');
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

// ---- Phone access (second listener; see hud/remote.js + docs/PHONE.md) ----
// Files the phone may load before signing in: the sign-in page and the home-screen icon/manifest.
const REMOTE_PUBLIC = new Set(['/login.html', '/manifest.webmanifest', '/icon-180.png', '/icon-512.png']);
const loginLimiter = makeLoginLimiter();
const pairing = makePairing();

// The PC's private Tailscale address (MagicDNS name), e.g. liamspc.tailXXXX.ts.net. Override with
// ADMIN_BRAIN_PHONE_HOST if Tailscale lives elsewhere. Resolves null if Tailscale isn't signed in.
function tailscaleHost() {
  if (process.env.ADMIN_BRAIN_PHONE_HOST) return Promise.resolve(process.env.ADMIN_BRAIN_PHONE_HOST);
  const exe = process.env.ADMIN_BRAIN_TAILSCALE ||
    (process.platform === 'win32' ? 'C:\\Program Files\\Tailscale\\tailscale.exe' : 'tailscale');
  return new Promise((resolve) => {
    execFile(exe, ['status', '--json'], { timeout: 5000, windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      try {
        const j = JSON.parse(stdout);
        const name = j && j.BackendState === 'Running' && j.Self && String(j.Self.DNSName || '').replace(/\.$/, '');
        resolve(name || null);
      } catch { resolve(null); }
    });
  });
}

// Desktop-only: make a fresh pairing code + QR. Creates the token and starts the phone listener on
// first use, so phone access turns on the first time you pair from the PC.
async function createPairing() {
  ensureToken();
  startRemote();
  const host = await tailscaleHost();
  const { code, expiresAt } = pairing.create();
  const url = host ? `https://${host}/login.html#code=${code}` : null;
  const svg = url ? await QRCode.toString(url, { type: 'svg', margin: 1, color: { dark: '#000000', light: '#ffffff' } }) : null;
  return {
    ok: true, code, expiresAt, url, svg, host,
    output: host ? 'Scan the QR with your iPhone camera.' : 'Tailscale is not signed in on this PC, so there is no phone address yet. The code still works once it is.',
  };
}

function serveFile(res, name, code = 200) {
  const file = path.join(PUBLIC, name);
  res.writeHead(code, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

// Returns true if it fully handled the request (sign-in, refusal), false to continue routing.
async function remoteGate(req, res, url) {
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-content-type-options', 'nosniff');
  const token = readToken();
  if (!token) { sendJson(res, 503, { ok: false, output: 'Phone access is off: no token file. Run  npm run hud:token  on the PC.' }); return true; }

  // Capture inbox: a Bearer CAPTURE token opens POST /api/capture and nothing else (hud/capture.js).
  // A Bearer header anywhere else is ignored, so it can never stand in for the sign-in cookie.
  if (req.method === 'POST' && url.pathname === CAPTURE_PATH && bearerOf(req)) {
    if (loginLimiter.locked()) { sendJson(res, 429, { ok: false, output: 'Too many wrong tokens. Try again in 15 minutes.' }); return true; }
    if (!isCaptureAuthed(req, url.pathname)) {
      loginLimiter.fail();
      sendJson(res, 401, { ok: false, output: 'Wrong capture token. Make a new one with CAPTURE TOKEN in the HUD on the PC.' });
      return true;
    }
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) {
      sendJson(res, 415, { ok: false, output: 'JSON only.' });
      return true;
    }
    res.setHeader('cache-control', 'no-store');
    return false; // continue to the capture route
  }

  if (req.method === 'POST' && url.pathname === '/api/login') {
    if (loginLimiter.locked()) { sendJson(res, 429, { ok: false, output: 'Too many wrong tokens. Try again in 15 minutes.' }); return true; }
    let body = {};
    try { body = JSON.parse((await readBody(req)) || '{}') || {}; } catch {}
    const good = body.code != null ? pairing.consume(String(body.code)) : checkToken(String(body.token || ''), token);
    if (!good) {
      loginLimiter.fail();
      sendJson(res, 401, { ok: false, output: body.code != null ? 'That code is wrong or expired. Press PAIR PHONE on the PC for a new one.' : 'Wrong token.' });
      return true;
    }
    loginLimiter.reset();
    res.setHeader('set-cookie', sessionCookie(token));
    sendJson(res, 200, { ok: true, output: 'Signed in.' });
    return true;
  }

  if (!isSignedIn(req, token)) {
    if (url.pathname.startsWith('/api/')) sendJson(res, 401, { ok: false, output: 'Sign in first.' });
    else if (req.method === 'GET' && REMOTE_PUBLIC.has(url.pathname)) serveStatic(req, res);
    else serveFile(res, 'login.html');
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/logout') {
    res.setHeader('set-cookie', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
    sendJson(res, 200, { ok: true, output: 'Signed out.' });
    return true;
  }
  if (url.pathname.startsWith('/api/')) {
    if (!isAllowedRemote(req.method, url.pathname)) {
      sendJson(res, 403, { ok: false, output: 'Not available from the phone. Use the HUD on the PC for this.' });
      return true;
    }
    if (req.method === 'POST' && !String(req.headers['content-type'] || '').startsWith('application/json')) {
      sendJson(res, 415, { ok: false, output: 'JSON only.' });
      return true;
    }
    res.setHeader('cache-control', 'no-store');
  }
  return false;
}

const handle = (remote) => async (req, res) => {
  try {
    const url = new URL(req.url, `http://${HOST}`);
    if (remote && await remoteGate(req, res, url)) return;
    if (req.method === 'GET' && url.pathname === '/api/whoami') return sendJson(res, 200, { remote });
    // Desktop only (not in the phone allowlist): a fresh pairing code + QR for the phone.
    if (req.method === 'POST' && url.pathname === '/api/pair') return sendJson(res, 200, await createPairing());
    // Capture inbox: save a note to vault/Inbox. Phone: cookie or Bearer capture token (remoteGate).
    if (req.method === 'POST' && url.pathname === CAPTURE_PATH) {
      const raw = await readBody(req);
      if (raw.length > 20000) return sendJson(res, 413, { ok: false, output: 'Too large.' });
      let body = null;
      try { body = JSON.parse(raw || '{}'); } catch { return sendJson(res, 400, { ok: false, output: 'Body must be JSON.' }); }
      const v = validateCapture(body);
      if (!v.ok) return sendJson(res, 400, { ok: false, output: v.error });
      const { name } = writeCapture(vaultPath(), v.value);
      return sendJson(res, 200, { ok: true, output: `Saved to Inbox: ${v.value.text.slice(0, 60)}`, name });
    }
    // Desktop only (not in the phone allowlist): make a new capture token for the iPhone Shortcut.
    if (req.method === 'POST' && url.pathname === '/api/capture-token') {
      const token = rotateCaptureToken();
      const host = await tailscaleHost();
      return sendJson(res, 200, { ok: true, token, url: host ? `https://${host}${CAPTURE_PATH}` : null,
        output: host ? 'New capture token made. Any older Shortcut token stops working.' : 'Token made, but Tailscale is not signed in on this PC, so there is no phone address yet.' });
    }
    // Files tab: fixed vault folders only (hud/files.js validates folder + name).
    if (url.pathname === '/api/files' || url.pathname === '/api/file') {
      try {
        const v = vaultPath();
        if (req.method === 'GET' && url.pathname === '/api/files') {
          const folder = url.searchParams.get('folder') || 'People';
          return sendJson(res, 200, { folders: Object.keys(FOLDERS), folder, files: listFiles(v, folder) });
        }
        if (req.method === 'GET' && url.pathname === '/api/file')
          return sendJson(res, 200, readFile(v, url.searchParams.get('folder'), url.searchParams.get('name')));
        if (req.method === 'POST' && url.pathname === '/api/file') {
          const b = JSON.parse((await readBody(req)) || '{}');
          return sendJson(res, 200, saveFile(v, b.folder, b.name, { body: b.body, create: !!b.create, baseMtime: b.baseMtime, date: today() }));
        }
      } catch (e) {
        if (e instanceof FilesError) return sendJson(res, e.code, { error: e.message });
        throw e;
      }
    }
    // Daily briefing: rendered note, and Listen (Kokoro audio made once per script, then streamed).
    if (req.method === 'GET' && url.pathname === '/api/briefing/today')
      return sendJson(res, 200, briefingView(vaultPath(), localDate(new Date())));
    if (url.pathname === '/api/briefing/listen') {
      let date = url.searchParams.get('date');
      if (req.method === 'POST') {
        try { date = JSON.parse((await readBody(req)) || '{}').date; } catch { date = null; }
      }
      if (!DATE_RE.test(String(date || ''))) return sendJson(res, 400, { error: 'bad date' });
      if (req.method === 'POST') return sendJson(res, 200, startAudioJob(vaultPath(), date));
      if (req.method === 'GET') return sendJson(res, 200, audioStatus(vaultPath(), date));
    }
    if (req.method === 'GET' && url.pathname === '/api/briefing/audio')
      return sendBriefingAudio(req, res, vaultPath(), url.searchParams.get('date'));
    // Daily briefing section switches (skills/briefing/settings.js). A section that is off is not fetched.
    if (url.pathname === '/api/briefing/settings') {
      const v = vaultPath();
      const view = (st) => ({ sections: BRIEFING_SECTIONS.map((x) => ({ key: x.key, label: x.label, on: st[x.key] })) });
      if (req.method === 'GET') return sendJson(res, 200, view(readBriefingSettings(v)));
      if (req.method === 'POST') {
        try {
          const { section, on } = JSON.parse((await readBody(req)) || '{}');
          return sendJson(res, 200, view(setBriefingSection(v, section, on)));
        } catch (e) {
          return sendJson(res, 400, { error: e.message });
        }
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/overview') return sendJson(res, 200, await overview());
    if (req.method === 'GET' && url.pathname === '/api/trends')
      return sendJson(res, 200, trendSeries(url.searchParams.get('metric') || 'projects_active'));
    if (req.method === 'POST' && url.pathname.startsWith('/api/run/'))
      return sendJson(res, 200, await runSkill(url.pathname.slice('/api/run/'.length)));
    if (req.method === 'GET' && url.pathname === '/api/usage') return sendJson(res, 200, normalizeUsage(readUsageResets(), Date.now()));
    if (req.method === 'GET' && url.pathname === '/api/cycles') return sendJson(res, 200, listCycles());
    if (req.method === 'GET' && url.pathname === '/api/goals') return sendJson(res, 200, await goalsBoard());
    if (req.method === 'POST' && url.pathname === '/api/project/add-goal') {
      let r = { ok: false, output: 'Bad request.' };
      try {
        const { project, text, kind } = JSON.parse((await readBody(req)) || '{}');
        const res2 = addProjectGoal(String(project || ''), String(text || ''), kind ? String(kind) : 'checkpoint');
        r = res2.ok ? { ok: true, output: `Added goal to ${project}.` } : { ok: false, output: res2.error || 'failed' };
      } catch (e) { r = { ok: false, output: String((e && e.message) || e) }; }
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && url.pathname === '/api/project/create') {
      let r = { ok: false, error: 'Bad request.' };
      try {
        const input = JSON.parse((await readBody(req)) || '{}');
        r = createProject(input && typeof input === 'object' ? input : {});
      } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
      return sendJson(res, r.ok ? 201 : 400, r);
    }
    if (req.method === 'POST' && url.pathname === '/api/project/delete-goal') {
      let r = { ok: false, output: 'Bad request.' };
      try {
        const { project, goal } = JSON.parse((await readBody(req)) || '{}');
        const res2 = deleteProjectGoal(String(project || ''), String(goal || ''));
        r = res2.ok ? { ok: true, output: `Deleted goal from ${project}.` } : { ok: false, output: res2.error || 'failed' };
      } catch (e) { r = { ok: false, output: String((e && e.message) || e) }; }
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && url.pathname === '/api/project/goal-kind') {
      let r = { ok: false, output: 'Bad request.' };
      try {
        const { project, goal, kind } = JSON.parse((await readBody(req)) || '{}');
        const res2 = setProjectGoalKind(String(project || ''), String(goal || ''), String(kind || ''));
        r = res2.ok ? { ok: true, output: `Set ${goal} → ${kind}.` } : { ok: false, output: res2.error || 'failed' };
      } catch (e) { r = { ok: false, output: String((e && e.message) || e) }; }
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && url.pathname === '/api/project/edit-goal') {
      let r = { ok: false, output: 'Bad request.' };
      try {
        const { project, goal, text } = JSON.parse((await readBody(req)) || '{}');
        const res2 = editProjectGoal(String(project || ''), String(goal || ''), String(text || ''));
        r = res2.ok ? { ok: true, output: `Edited goal in ${project}.` } : { ok: false, output: res2.error || 'failed' };
      } catch (e) { r = { ok: false, output: String((e && e.message) || e) }; }
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && url.pathname === '/api/project/goal-description') {
      let r = { ok: false, output: 'Bad request.' };
      try {
        const { project, goal, description } = JSON.parse((await readBody(req)) || '{}');
        const res2 = description != null && typeof description !== 'string'
          ? { ok: false, error: 'description must be a string' }
          : setProjectGoalDescription(String(project || ''), String(goal || ''), description ?? '');
        r = res2.ok ? { ok: true, output: `${String(description ?? '').trim() ? 'Saved' : 'Cleared'} description for ${goal}.` } : { ok: false, output: res2.error || 'failed' };
      } catch (e) { r = { ok: false, output: String((e && e.message) || e) }; }
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && url.pathname === '/api/project/goal-done') {
      let r = { ok: false, output: 'Bad request.' };
      try {
        const { project, goal, done } = JSON.parse((await readBody(req)) || '{}');
        const res2 = setProjectGoalDone(String(project || ''), String(goal || ''), done);
        r = res2.ok ? { ok: true, output: `${done ? 'Marked done' : 'Reopened'}: ${goal}` } : { ok: false, output: res2.error || 'failed' };
      } catch (e) { r = { ok: false, output: String((e && e.message) || e) }; }
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && url.pathname === '/api/project/reorder-goals') {
      let r = { ok: false, output: 'Bad request.' };
      try {
        const { project, order } = JSON.parse((await readBody(req)) || '{}');
        const res2 = reorderProjectGoals(String(project || ''), Array.isArray(order) ? order : []);
        r = res2.ok ? { ok: true, output: `Reordered goals for ${project}.` } : { ok: false, output: res2.error || 'failed' };
      } catch (e) { r = { ok: false, output: String((e && e.message) || e) }; }
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && url.pathname === '/api/loop/select-goal') {
      let r = { ok: false, output: 'Bad request.' };
      try {
        const { project, goal } = JSON.parse((await readBody(req)) || '{}');
        r = await selectGoal(project ? String(project) : '', goal ? String(goal) : '');
      } catch (e) { r = { ok: false, output: String((e && e.message) || e) }; }
      return sendJson(res, 200, r);
    }
    if (req.method === 'POST' && url.pathname === '/api/loop/run') {
      let r = { ok: false, output: 'Bad request.' };
      try {
        const { stage, project } = JSON.parse((await readBody(req)) || '{}');
        r = await runLoopStage(String(stage || ''), project ? String(project) : '');
      } catch (e) { r = { ok: false, output: String((e && e.message) || e) }; }
      return sendJson(res, 200, r);
    }
    if (req.method === 'POST' && url.pathname === '/api/cycle/approve') {
      let r = { ok: false, output: 'Bad request.' };
      try {
        const { base } = JSON.parse((await readBody(req)) || '{}');
        r = approveCycle(String(base || ''));
      } catch (e) { r = { ok: false, output: String((e && e.message) || e) }; }
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && url.pathname === '/api/project/webapp') {
      let r = { ok: false, output: 'Bad request.' };
      try {
        const { project } = JSON.parse((await readBody(req)) || '{}');
        r = await launchWebapp(String(project || ''));
      } catch (e) { r = { ok: false, output: String((e && e.message) || e) }; }
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && url.pathname === '/api/project/update') {
      let ok = false;
      try {
        const { project, field, value } = JSON.parse((await readBody(req)) || '{}');
        ok = updateProjectField(project, field, value);
      } catch {}
      return sendJson(res, ok ? 200 : 400, { ok });
    }
    if (req.method === 'GET') return serveStatic(req, res);
    res.writeHead(405);
    res.end('Method not allowed');
  } catch (e) {
    sendJson(res, 500, { error: String((e && e.message) || e) });
  }
};

const server = http.createServer(handle(false));

// Phone listener: only when a token exists (or on the first PAIR PHONE), and only on 127.0.0.1 —
// Tailscale serve forwards to it.
let remoteServer = null;
function startRemote() {
  if (remoteServer || !readToken()) return;
  remoteServer = http.createServer(handle(true));
  remoteServer.on('error', (err) => {
    console.error(`Phone listener not started on ${HOST}:${REMOTE_PORT}: ${err && err.message ? err.message : err}`);
    remoteServer = null;
  });
  remoteServer.listen(REMOTE_PORT, HOST, () => {
    console.log(`Phone access   → http://${HOST}:${REMOTE_PORT}  (reach it via Tailscale serve; pair with PAIR PHONE in the HUD)`);
  });
}
if (readToken()) startRemote();
else console.log('Phone access off. Press PAIR PHONE in the HUD to turn it on.');

// Fail friendly instead of throwing an unhandled 'error' with a stack trace.
server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`\nPort ${PORT} is already in use — the HUD is probably already running.`);
    console.error(`Open it at  http://${HOST}:${PORT}`);
    console.error(`Or free the port and retry:`);
    console.error(`  PowerShell:  Get-NetTCPConnection -LocalPort ${PORT} -State Listen | Select -Expand OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force }`);
    console.error(`  (or set a different port:  $env:ADMIN_BRAIN_HUD_PORT=4174; npm run hud )\n`);
    process.exit(1);
  }
  console.error(`HUD server error: ${err && err.message ? err.message : err}`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`Admin Brain HUD → http://${HOST}:${PORT}  (Ctrl+C to stop)`);
});
