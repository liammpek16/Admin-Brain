// briefing skill — the daily briefing: job hunt + general news + AI, written to
// vault/Briefings/<date>.md. Deterministic and $0: no LLM. Network only to read the public
// RSS/Atom feeds in sources.json; the job-hunt section reads the Job Hunt board's SQLite
// database READ-ONLY (that board's own Gmail sync fills it — this skill never touches Gmail).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFromXml } from '@extractus/feed-extractor';
import { upsertNote, isMain, vaultPath, listMarkdown, readNote } from '../../adapters/obsidian/index.js';
import { SECTIONS, readSettings, setSection } from './settings.js';
import { getProjects } from '../vault/vault.js';
import { focusToday, openInbox } from '../inbox/inbox.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
export const TZ = process.env.ADMIN_BRAIN_TZ || 'America/New_York';
const HOUR = 3600_000;

// ---------- dates ----------
/** YYYY-MM-DD of a Date in the briefing time zone. */
export const localDate = (d, tz = TZ) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
const fmtTime = (d, tz = TZ) =>
  new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d);
const fmtDay = (d, tz = TZ) =>
  new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(d);
const fmtLong = (d, tz = TZ) =>
  new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(d);

// ---------- feeds ----------
export function loadSources(file = path.join(__dirname, 'sources.json')) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) admin-brain-briefing/0.1';

async function fetchText(url, ms = 15000) {
  const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

const SOURCE_SUFFIX = /\s+[-–—|]\s+(AP News|Associated Press|Reuters|BBC News|NPR)\s*$/i;
const clean = (s) => String(s || '').replace(/\s+/g, ' ').replace(SOURCE_SUFFIX, '').trim();

/** Parse an RSS/Atom document into normalized items. `rank` keeps the feed's own (editorial) order. */
export function parseFeed(xml, source) {
  const feed = extractFromXml(xml, { descriptionMaxLen: 240 });
  return (feed?.entries || [])
    .map((e, rank) => ({
      source: source.name,
      sourceId: source.id,
      group: source.group || 'news',
      title: clean(e.title),
      link: e.link || '',
      published: e.published ? new Date(e.published) : null,
      rank,
    }))
    .filter((i) => i.title && i.link);
}

/** Hacker News front page (Algolia API, JSON) → normalized items. */
export function parseHn(json, source) {
  return (json?.hits || []).map((h, rank) => ({
    source: source.name,
    sourceId: source.id,
    group: source.group || 'community',
    title: clean(h.title),
    link: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
    discussion: `https://news.ycombinator.com/item?id=${h.objectID}`,
    points: h.points || 0,
    comments: h.num_comments || 0,
    published: h.created_at ? new Date(h.created_at) : null,
    rank,
  }));
}

/** Fetch every source in parallel. A failed source is reported, never fatal. */
export async function fetchAll(sources) {
  const all = [...(sources.news || []).map((s) => ({ ...s, section: 'news' })), ...(sources.ai || []).map((s) => ({ ...s, section: 'ai' }))];
  const results = await Promise.all(
    all.map(async (s) => {
      try {
        const text = await fetchText(s.url);
        const items = s.type === 'hn' ? parseHn(JSON.parse(text), s) : parseFeed(text, s);
        return { source: s, items, error: null };
      } catch (err) {
        return { source: s, items: [], error: err.message || String(err) };
      }
    })
  );
  return {
    news: results.filter((r) => r.source.section === 'news').flatMap((r) => r.items),
    ai: results.filter((r) => r.source.section === 'ai').flatMap((r) => r.items),
    failed: results.filter((r) => r.error).map((r) => ({ name: r.source.name, id: r.source.id, error: r.error })),
    ok: results.filter((r) => !r.error).length,
    total: results.length,
  };
}

// ---------- "seen" memory: an item is shown on the first day it appears, not every day ----------
export function loadSeen(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}
export function saveSeen(file, seen, date, keepDays = 30) {
  const cutoff = new Date(Date.parse(date) - keepDays * 24 * HOUR).toISOString().slice(0, 10);
  const pruned = Object.fromEntries(Object.entries(seen).filter(([, d]) => d >= cutoff));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(pruned, null, 1), 'utf8');
}
/** Fresh = not shown on an EARLIER day (re-running the same day shows the same items). */
const fresh = (seen, date) => (i) => !seen[i.link] || seen[i.link] >= date;
const recent = (now, hours) => (i) => !i.published || now - i.published <= hours * HOUR;

// ---------- general news: cluster the same story across outlets, rank by coverage ----------
const STOP = new Set(
  ('the a an and or of to in on at for from with by as is are was were be been after before over into ' +
    'about amid says said say new more than its it this that his her their they we you who what why how ' +
    'will would could can may not no up out off us live latest news report reports')
    .split(' ')
);
export const tokens = (t) =>
  new Set(
    t.toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
      .filter((w) => w.length > 2 && !STOP.has(w))
  );
export function similar(a, b) {
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  const jac = shared / (a.size + b.size - shared || 1);
  return jac >= 0.3 || shared >= 3;
}

const SOURCE_PRIORITY = ['AP', 'Reuters', 'BBC', 'NPR'];

/** Group items into stories; score = distinct outlets first, then how high the outlets ranked it. */
export function topNews(items, { limit = 8, perSource = 25 } = {}) {
  const capped = [];
  const count = {};
  for (const i of [...items].sort((a, b) => a.rank - b.rank)) {
    count[i.sourceId] = (count[i.sourceId] || 0) + 1;
    if (count[i.sourceId] <= perSource) capped.push({ ...i, tok: tokens(i.title) });
  }
  const clusters = [];
  for (const it of capped) {
    const c = clusters.find((c) => c.items.some((x) => similar(x.tok, it.tok)));
    if (c) c.items.push(it);
    else clusters.push({ items: [it] });
  }
  for (const c of clusters) {
    const outlets = [...new Set(c.items.map((i) => i.source))];
    c.outlets = outlets.sort((a, b) => SOURCE_PRIORITY.indexOf(a) - SOURCE_PRIORITY.indexOf(b));
    c.bestRank = Math.min(...c.items.map((i) => i.rank));
    c.score = outlets.length * 100 - c.bestRank;
    c.lead = [...c.items].sort(
      (a, b) => SOURCE_PRIORITY.indexOf(a.source) - SOURCE_PRIORITY.indexOf(b.source) || a.rank - b.rank
    )[0];
    c.also = outlets.filter((o) => o !== c.lead.source).map((o) => c.items.find((i) => i.source === o));
  }
  return clusters.sort((a, b) => b.score - a.score).slice(0, limit);
}

// ---------- AI: tag each item with why a sales engineer at an AI company should care ----------
export const AI_TAGS = [
  { tag: 'model', re: /\b(gpt[-\u2011 ]?\d|o\d(-mini)?\b|claude (opus|sonnet|haiku|fable|\d)|(opus|sonnet|haiku) \d|gemini \d|gemma|llama ?\d|mistral|grok ?\d|deepseek|qwen|new models?|frontier model|open[- ]weights?|(language|reasoning|video|image|coding|foundation) models?|benchmark)/i,
    angle: 'Know what changed (price, context, speed, benchmarks): buyers ask how it compares.' },
  { tag: 'agents/MCP', re: /\b(agent|agentic|mcp|model context protocol|tool use|computer use|workflow|copilot|coding assistant|claude code|codex)/i,
    angle: 'Demo material: how it plugs into a customer’s systems and who approves its actions.' },
  { tag: 'enterprise', re: /\b(enterprise|security|privacy|compliance|soc ?2|hipaa|gdpr|governance|regulat|lawsuit|copyright|safety|risk)/i,
    angle: 'Objection-handling: data use, compliance and risk questions you will be asked.' },
  { tag: 'business', re: /\b(raise[sd]?|funding|valuation|series [a-f]|acquir|ipo|revenue|pricing|price|partnership|deal|hiring|layoff)/i,
    angle: 'Market map: who is growing and hiring — target companies and talking points.' },
];
const AI_FILTER = /\b(ai|a\.i\.|llm|gpt|claude|gemini|anthropic|openai|deepmind|model|agent|mcp|machine learning|neural|chatbot|copilot|inference|transformer|nvidia|rag|embedding)\b/i;

export const tagAI = (title) => AI_TAGS.filter((t) => t.re.test(title)).map((t) => t.tag);

/** Pick the AI items for today, per group, newest first (HN by points, AI stories only). */
export function pickAI(items, { now = new Date(), seen = {}, date = localDate(now) } = {}) {
  const isFresh = fresh(seen, date);
  const newest = (a, b) => (b.published || 0) - (a.published || 0);
  // perSource keeps one prolific outlet from crowding out the rest of its group.
  const take = (group, hours, n, { filter = () => true, sort = newest, perSource = n } = {}) => {
    const count = {};
    return items.filter((i) => i.group === group).filter(recent(now, hours)).filter(isFresh).filter(filter)
      .sort(sort)
      .filter((i) => (count[i.sourceId] = (count[i.sourceId] || 0) + 1) <= perSource)
      .slice(0, n).map((i) => ({ ...i, tags: tagAI(i.title) }));
  };
  return {
    labs: take('labs', 168, 6, { perSource: 2 }), // labs post rarely; the seen-list stops repeats
    industry: take('industry', 36, 6, { perSource: 4 }),
    analysis: take('analysis', 96, 5, { filter: (i) => i.sourceId === 'importai' || AI_FILTER.test(i.title), perSource: 3 }),
    community: take('community', 36, 5, { filter: (i) => AI_FILTER.test(i.title), sort: (a, b) => b.points - a.points }),
  };
}

// ---------- job hunt: read the Job Hunt board (jobhunt.db) read-only ----------
export const defaultJobHuntDb = () =>
  process.env.ADMIN_BRAIN_JOBHUNT_DB || path.resolve(ROOT, '..', 'job-hunt', 'data', 'jobhunt.db');

/** Load raw job-hunt facts. Returns null when the board's database is not there. */
export async function loadJobHunt(dbFile = defaultJobHuntDb()) {
  if (!fs.existsSync(dbFile)) return null;
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    const meta = (k) => {
      const r = db.prepare('SELECT value FROM meta WHERE key = ?').get(k);
      try { return r ? JSON.parse(r.value) : null; } catch { return null; }
    };
    const since = new Date(Date.now() - 8 * 24 * HOUR).toISOString();
    return {
      interviews: meta('mail.interviews') || [],
      runs: meta('mail.runs') || [],
      review: meta('mail.review') || [],
      statusCounts: db.prepare('SELECT status, COUNT(*) AS n FROM jobs GROUP BY status').all().map((r) => ({ ...r })),
      events: db
        .prepare(
          `SELECT e.at, e.kind, e.from_status, e.to_status, e.cause, e.data, j.company, j.title
             FROM events e LEFT JOIN jobs j ON j.id = e.job_id
            WHERE e.kind = 'status' AND e.at >= ? ORDER BY e.at DESC`
        )
        .all(since)
        .map((r) => ({ ...r })),
      followUps: db
        .prepare(`SELECT company, title, follow_up_at FROM jobs WHERE follow_up_at IS NOT NULL AND status IN ('applied','screening','interview','assessment')`)
        .all()
        .map((r) => ({ ...r })),
    };
  } finally {
    db.close();
  }
}

/** Interview prep sheets: vault/Plans/*prep*.md. */
export function loadPrepSheets() {
  return listMarkdown('Plans')
    .filter((f) => /prep/i.test(path.basename(f)))
    .map((f) => {
      const n = readNote(f);
      return { name: n.name, title: (n.body.match(/^#\s+(.+)$/m) || [])[1] || n.name, mtime: n.mtime };
    });
}

const companyKey = (s) => String(s || '').toLowerCase().replace(/\b(ai|inc|labs?|technologies|corp)\b/g, '').replace(/[^a-z0-9]/g, '');
export function findPrep(company, sheets) {
  const k = companyKey(company);
  if (!k) return null;
  return sheets.find((s) => companyKey(s.name).includes(k) || companyKey(s.title).includes(k)) || null;
}

const MOVE_LABEL = {
  rejected: 'Rejected', screening: 'Screen invite', interview: 'Interview invite', assessment: 'Assessment',
  offer: 'Offer', ghosted: 'Marked ghosted (30 days silent)',
};

/** Turn job-hunt facts into the section's data. Pure — easy to test. */
export function jobHuntView(jh, sheets, now = new Date()) {
  if (!jh) return null;
  const today = localDate(now);
  const dayAgo = now - 24 * HOUR;
  const interviews = jh.interviews
    .map((iv) => ({ ...iv, startD: iv.start ? new Date(iv.start) : null }))
    .filter((iv) => iv.needsBooking || (iv.startD && iv.startD - now > -2 * HOUR))
    .map((iv) => ({ ...iv, prep: findPrep(iv.company, sheets) }))
    .sort((a, b) => (a.startD || Infinity) - (b.startD || Infinity));
  const todays = interviews.filter((iv) => iv.startD && localDate(iv.startD) === today);
  const upcoming = interviews.filter(
    (iv) => !todays.includes(iv) && (iv.needsBooking || (iv.startD && iv.startD - now <= 14 * 24 * HOUR))
  );
  const moves = jh.events
    .filter((e) => Date.parse(e.at) >= dayAgo && MOVE_LABEL[e.to_status])
    .map((e) => ({ label: MOVE_LABEL[e.to_status], status: e.to_status, company: e.company, title: e.title, at: e.at }));
  const lastRun = jh.runs.length ? new Date(jh.runs[jh.runs.length - 1].at) : null;
  const counts = Object.fromEntries(jh.statusCounts.map((r) => [r.status, r.n]));
  const followUps = jh.followUps.filter((f) => String(f.follow_up_at).slice(0, 10) <= today);
  return { todays, upcoming, moves, lastRun, stale: !lastRun || now - lastRun > 26 * HOUR, counts, review: jh.review.length, followUps };
}

// ---------- render ----------
const md = (s) => String(s || '').replace(/([[\]|*_`])/g, '\\$1');
const link = (text, url) => (url ? `[${md(text)}](${url})` : md(text));
const tagStr = (tags) => (tags?.length ? ` · _${tags.join(', ')}_` : '');

function renderJobHunt(v, now) {
  const L = ['## Job hunt'];
  if (!v) return [...L, '_Job Hunt board not found (set ADMIN_BRAIN_JOBHUNT_DB)._', ''];
  const ivLine = (iv, withDay) => {
    const when = iv.needsBooking
      ? '**needs booking**'
      : `${withDay ? `${fmtDay(iv.startD)} ` : ''}${fmtTime(iv.startD)}${iv.end ? `–${fmtTime(new Date(iv.end))}` : ''}`;
    const where = iv.location ? ` · ${/^https?:/.test(iv.location) ? link('join', iv.location) : md(iv.location)}` : '';
    const prep = iv.prep ? ` · prep: [[${iv.prep.name}]]` : ' · ⚠ **no prep sheet yet**';
    return `- ${when} — **${md(iv.company)}** · ${md(iv.title || '')}${where}${prep}`;
  };
  L.push('### Today');
  L.push(...(v.todays.length ? v.todays.map((iv) => ivLine(iv, false)) : ['- No interviews today.']));
  L.push('', '### Past 24 hours');
  L.push(
    ...(v.moves.length
      ? v.moves.map((m) => `- ${m.status === 'rejected' ? '✗' : m.status === 'ghosted' ? '·' : '↑'} ${m.label}: **${md(m.company)}** — ${md(m.title)}`)
      : ['- No rejections or new invites.'])
  );
  if (v.review) L.push(`- ${v.review} email${v.review === 1 ? '' : 's'} waiting in the board's review tray.`);
  L.push('', '### Upcoming (next 14 days) & prep');
  L.push(...(v.upcoming.length ? v.upcoming.map((iv) => ivLine(iv, true)) : ['- Nothing scheduled.']));
  if (v.followUps.length) {
    const names = v.followUps.slice(0, 6).map((f) => md(f.company)).join(', ');
    const more = v.followUps.length > 6 ? ` +${v.followUps.length - 6} more` : '';
    L.push(`- Follow-ups due (${v.followUps.length}): ${names}${more} — see the Job Hunt dashboard.`);
  }
  const c = v.counts;
  const pipe = ['applied', 'screening', 'interview', 'assessment', 'offer', 'rejected', 'ghosted']
    .filter((s) => c[s]).map((s) => `${c[s]} ${s}`).join(' · ');
  L.push('', `**Pipeline:** ${pipe || 'empty'}`);
  L.push(
    v.lastRun
      ? `_Email sync last ran ${fmtDay(v.lastRun)} ${fmtTime(v.lastRun)}${v.stale ? ' — ⚠ over a day old, so this section may be behind' : ''}._`
      : '_⚠ The Job Hunt email sync has never run — rejections and invites are not tracked yet._'
  );
  return [...L, ''];
}

const ALL_ON = { jobHunt: true, news: true, ai: true };

// ---------- today's focus: the same list as the HUD's "Focus today" (skills/inbox focusToday) ----------
/** The HUD's Focus today strings ("Project: next", "Start Project: next", "Triage: text"). */
export async function loadFocus() {
  return focusToday(await getProjects(), openInbox());
}

/** "Dota Coach: Add X" → { kind: 'next', project: 'Dota Coach', task: 'Add X' } (also Start / Triage). */
export function focusItems(strings = []) {
  return strings.map((f) => {
    const m = String(f).match(/^(Triage|Start (.+?)|(.+?)): (.*)$/);
    if (!m) return { kind: 'other', project: '', task: String(f) };
    if (m[1] === 'Triage') return { kind: 'triage', project: '', task: m[4] };
    if (m[2]) return { kind: 'start', project: m[2], task: m[4] };
    return { kind: 'next', project: m[3], task: m[4] };
  });
}

const lowerFirst = (t) => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
const focusPhrase = (f) =>
  f.kind === 'triage' ? `triage "${md(f.task)}"`
    : f.kind === 'start' ? `start **${md(f.project)}** (${md(f.task)})`
    : f.kind === 'next' ? `${md(lowerFirst(f.task))} in **${md(f.project)}**`
    : md(f.task);

/** One line near the top, not a section: "Today's focus: X in Dota Coach, then Y in Admin Brain, then …". */
export function focusLine(items) {
  if (!items.length) return null;
  return `**Today's focus:** ${items.map(focusPhrase).join(', then ')}.`;
}

export function renderBriefing({ now = new Date(), news = [], ai = {}, jobHunt = null, failed = [], ok = 0, total = 0, sections = ALL_ON, focus = [] }) {
  const aiCount = Object.values(ai).reduce((n, a) => n + a.length, 0);
  const headlines = news.length + aiCount;
  const L = [`# Daily briefing — ${fmtLong(now)}`, ''];
  L.push(`> ${headlines} headlines · about ${Math.max(1, Math.round(headlines * 0.2))} min · ${ok}/${total} sources ok` +
    (failed.length ? ` (failed: ${failed.map((f) => f.name).join(', ')})` : ''));
  const off = SECTIONS.filter((x) => !sections[x.key]);
  if (off.length)
    L.push(`> Off: ${off.map((x) => x.label).join(', ')} — turn back on in the HUD or with \`npm run briefing -- --on ${off[0].cli}\`.`);
  L.push('');
  const fl = focusLine(focus);
  if (fl) L.push(fl, '');
  if (sections.jobHunt) L.push(...renderJobHunt(jobHunt, now));
  if (sections.news) L.push(...renderNews(news));
  if (sections.ai) L.push(...renderAI(ai, aiCount));
  return L.join('\n');
}

function renderNews(news) {
  const L = ['## General news'];
  if (!news.length) L.push('- (no stories — news sources unreachable)');
  news.forEach((c, i) => {
    const also = c.also.length ? ` · also ${c.also.map((a) => link(a.source, a.link)).join(', ')}` : '';
    L.push(`${i + 1}. ${link(c.lead.title, c.lead.link)} — ${c.lead.source}${also}`);
  });
  return [...L, ''];
}

function renderAI(ai, aiCount) {
  const L = ['## AI'];
  const groups = [
    ['labs', 'From the labs'],
    ['industry', 'Industry'],
    ['analysis', 'Analysis'],
    ['community', 'Hacker News'],
  ];
  if (!aiCount) L.push('- Nothing new since the last briefing.');
  for (const [key, label] of groups) {
    const items = ai[key] || [];
    if (!items.length) continue;
    L.push(`### ${label}`);
    for (const i of items) {
      const extra = key === 'community' ? ` · ${i.points} pts, ${link(`${i.comments} comments`, i.discussion)}` : ` — ${i.source}`;
      L.push(`- ${link(i.title, i.link)}${extra}${tagStr(i.tags)}`);
    }
    L.push('');
  }
  const used = new Set(Object.values(ai).flat().flatMap((i) => i.tags || []));
  const legend = AI_TAGS.filter((t) => used.has(t.tag));
  if (legend.length) {
    L.push('> [!tip] Why it matters for an SE');
    for (const t of legend) L.push(`> - _${t.tag}_ — ${t.angle}`);
    L.push('');
  }
  L.push('## SE talking points', '<!-- briefing:talking-points (filled in when the briefing runs through Claude) -->', '');
  return L;
}

/** Build the whole briefing. Injected fetch/job-hunt loaders keep this testable offline. */
export async function buildBriefing({
  now = new Date(),
  sources = loadSources(),
  fetcher = fetchAll,
  jobHuntLoader = loadJobHunt,
  focusLoader = loadFocus,
  sheets = null,
  seen = {},
  sections = ALL_ON,
} = {}) {
  const date = localDate(now);
  let focus = [];
  try { focus = focusItems(await focusLoader()); } catch (err) { console.error(`focus: ${err.message}`); }
  // A section that is off is never fetched or read: its sources are dropped before fetching.
  const noFeeds = { news: [], ai: [], failed: [], ok: 0, total: 0 };
  const wanted = { news: sections.news ? sources.news || [] : [], ai: sections.ai ? sources.ai || [] : [] };
  const feeds = wanted.news.length || wanted.ai.length ? await fetcher(wanted) : noFeeds;
  const newsItems = sections.news ? feeds.news.filter(recent(now, 30)) : [];
  const freshNews = newsItems.filter(fresh(seen, date));
  const news = sections.news ? topNews(freshNews.length >= 5 ? freshNews : newsItems) : [];
  const ai = sections.ai ? pickAI(feeds.ai, { now, seen, date }) : {};
  let jobHunt = null;
  if (sections.jobHunt) {
    let jh = null;
    try { jh = await jobHuntLoader(); } catch (err) { console.error(`job hunt: ${err.message}`); }
    jobHunt = jobHuntView(jh, sheets || loadPrepSheets(), now);
  }
  const body = renderBriefing({ now, news, ai, jobHunt, failed: feeds.failed, ok: feeds.ok, total: feeds.total, sections, focus });
  const shown = [...news.flatMap((c) => c.items.map((i) => i.link)), ...Object.values(ai).flat().map((i) => i.link)];
  const data = {
    type: 'briefing',
    date,
    generated: new Date().toISOString().slice(0, 16),
    sources_ok: feeds.ok,
    sources_total: feeds.total,
    ...(feeds.failed.length ? { sources_failed: feeds.failed.map((f) => f.id) } : {}),
    ...(sections.jobHunt ? { interviews_today: jobHunt?.todays.length || 0 } : {}),
    ...(SECTIONS.some((x) => !sections[x.key]) ? { sections_off: SECTIONS.filter((x) => !sections[x.key]).map((x) => x.cli) } : {}),
  };
  return { date, data, body, shown, failed: feeds.failed, facts: briefingFacts({ date, sections, news, ai, jobHunt, focus }) };
}

/** The briefing's content as plain data (no markdown) — saved as Briefings/<date>.json for the spoken script. */
export function briefingFacts({ date, sections = ALL_ON, news = [], ai = {}, jobHunt = null, focus = [] }) {
  const iv = (i) => ({
    company: i.company, title: i.title || '', start: i.start || null, end: i.end || null,
    needsBooking: !!i.needsBooking, prep: i.prep ? i.prep.name : null,
  });
  const aiItem = (i) => ({ title: i.title, source: i.source, tags: i.tags || [], ...(i.points != null ? { points: i.points } : {}) });
  return {
    date,
    sections,
    focus,
    jobHunt: sections.jobHunt && jobHunt
      ? {
          todays: jobHunt.todays.map(iv),
          upcoming: jobHunt.upcoming.map(iv),
          moves: jobHunt.moves.map((m) => ({ status: m.status, label: m.label, company: m.company, title: m.title })),
          followUps: jobHunt.followUps.length,
          counts: jobHunt.counts,
          stale: jobHunt.stale,
        }
      : null,
    news: sections.news ? news.map((c) => ({ title: c.lead.title, source: c.lead.source, outlets: c.outlets })) : [],
    ai: sections.ai
      ? Object.fromEntries(['labs', 'industry', 'analysis', 'community'].map((g) => [g, (ai[g] || []).map(aiItem)]))
      : null,
  };
}

/** Keep an existing note's filled-in talking points when the briefing is regenerated the same day. */
export function keepTalkingPoints(newBody, oldBody) {
  const grab = (b) => (b.match(/## SE talking points\n([\s\S]*)$/) || [])[1] || '';
  const old = grab(String(oldBody || '').replace(/\r\n/g, '\n')).trim(); // tolerate CRLF edits
  if (!old || old.startsWith('<!-- briefing:talking-points')) return newBody;
  return newBody.replace(/## SE talking points\n[\s\S]*$/, `## SE talking points\n${old}\n`);
}

// CLI: write today's briefing to vault/Briefings/<date>.md
//   --on <section> / --off <section>   switch a section (job-hunt, news, ai) and exit
//   --settings                         show which sections are on
if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  const flag = argv.findIndex((a) => a === '--on' || a === '--off');
  if (flag >= 0 || argv.includes('--settings')) {
    try {
      if (flag >= 0) setSection(vaultPath(), argv[flag + 1], argv[flag] === '--on');
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
    const s = readSettings(vaultPath());
    for (const x of SECTIONS) console.log(`${s[x.key] ? 'on ' : 'off'}  ${x.cli}`);
    process.exit(0);
  }
  const seenFile = path.join(vaultPath(), 'State', 'briefing-seen.json');
  const seen = loadSeen(seenFile);
  const { date, data, body, shown, failed, facts } = await buildBriefing({ seen, sections: readSettings(vaultPath()) });
  const target = path.join(vaultPath(), 'Briefings', `${date}.md`);
  const old = fs.existsSync(target) ? readNote(target).body : '';
  const file = upsertNote('Briefings', date, data, keepTalkingPoints(body, old));
  fs.writeFileSync(path.join(vaultPath(), 'Briefings', `${date}.json`), JSON.stringify(facts, null, 1), 'utf8');
  const { writeScript } = await import('./script.js');
  console.log(`Wrote spoken script -> ${writeScript(vaultPath(), date)}`);
  for (const l of shown) if (!seen[l]) seen[l] = date;
  saveSeen(seenFile, seen, date);
  for (const f of failed) console.error(`source failed: ${f.name} — ${f.error}`);
  console.log(`Wrote briefing -> ${file}`);
  if (process.argv.includes('--print')) console.log(`\n${body}`);
}
