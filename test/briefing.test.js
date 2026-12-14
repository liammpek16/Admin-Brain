import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readSettings, setSection } from '../skills/briefing/settings.js';
import {
  parseFeed, parseHn, topNews, tagAI, pickAI, jobHuntView, findPrep, buildBriefing, keepTalkingPoints, localDate,
} from '../skills/briefing/briefing.js';

const NOW = new Date('2026-12-14T14:00:00Z'); // 9:00 AM in New York
const SOURCES = { news: [{ id: 'ap', name: 'AP' }], ai: [{ id: 'anthropic', name: 'Anthropic', group: 'labs' }] };

const rss = (items) => `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><link>https://x</link>${items
  .map((i) => `<item><title>${i.t}</title><link>${i.l}</link><pubDate>${new Date(i.d || NOW).toUTCString()}</pubDate></item>`)
  .join('')}</channel></rss>`;
const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>S</title>
  <entry><title>Claude Opus 5 ships with MCP support</title><link href="https://s/1"/><updated>2026-12-14T10:00:00Z</updated><id>1</id></entry></feed>`;

test('parseFeed reads RSS and Atom, strips outlet suffixes, keeps feed order', () => {
  const r = parseFeed(rss([{ t: 'Quake hits China - AP News', l: 'https://a/1' }, { t: 'Second', l: 'https://a/2' }]), { id: 'ap', name: 'AP' });
  assert.equal(r[0].title, 'Quake hits China');
  assert.deepEqual(r.map((i) => i.rank), [0, 1]);
  const a = parseFeed(atom, { id: 'simonw', name: 'Simon Willison', group: 'analysis' });
  assert.equal(a[0].link, 'https://s/1');
  assert.equal(a[0].group, 'analysis');
});

test('parseHn builds discussion links', () => {
  const [h] = parseHn({ hits: [{ objectID: '7', title: 'An LLM thing', points: 300, num_comments: 9, created_at: NOW.toISOString() }] }, { id: 'hn', name: 'HN', group: 'community' });
  assert.equal(h.link, 'https://news.ycombinator.com/item?id=7');
  assert.equal(h.points, 300);
});

test('topNews puts stories covered by several outlets first', () => {
  const mk = (source, sourceId, title, rank) => ({ source, sourceId, title, link: `https://${sourceId}/${rank}`, rank });
  const items = [
    mk('BBC', 'bbc', 'Local council budget vote delayed', 0),
    mk('AP', 'ap', 'Strong earthquake in northwest China kills at least 62', 3),
    mk('BBC', 'bbc', 'China earthquake kills 61 as rescuers search northwest', 1),
    mk('NPR', 'npr', 'Earthquake in northwest China kills dozens', 2),
  ];
  const [first, second] = topNews(items);
  assert.deepEqual(first.outlets, ['AP', 'BBC', 'NPR']);
  assert.equal(first.lead.source, 'AP');
  assert.equal(second.items.length, 1);
});

test('tagAI flags model, agent and enterprise news but not generic launches', () => {
  assert.deepEqual(tagAI('Introducing GPT‑6.3 Astra'), ['model']);
  assert.ok(tagAI('Anthropic adds MCP connectors for enterprise SOC 2 customers').includes('agents/MCP'));
  assert.deepEqual(tagAI('In 2027, Apple could launch smart glasses'), []);
});

test('pickAI skips items shown on an earlier day and non-AI HN stories', () => {
  const items = [
    { group: 'labs', sourceId: 'openai', source: 'OpenAI', title: 'Old news', link: 'https://o/1', published: NOW },
    { group: 'labs', sourceId: 'openai', source: 'OpenAI', title: 'New model', link: 'https://o/2', published: NOW },
    { group: 'community', sourceId: 'hn', source: 'HN', title: 'Show HN: a bread recipe', link: 'https://h/1', points: 900, published: NOW },
    { group: 'community', sourceId: 'hn', source: 'HN', title: 'LLM agents in production', link: 'https://h/2', points: 50, published: NOW },
  ];
  const r = pickAI(items, { now: NOW, seen: { 'https://o/1': '2026-12-13', 'https://o/2': '2026-12-14' } });
  assert.deepEqual(r.labs.map((i) => i.link), ['https://o/2']);
  assert.deepEqual(r.community.map((i) => i.link), ['https://h/2']);
});

const sheets = [{ name: 'cassidy-ai-screen-prep', title: 'Cassidy AI — screening interview prep' }];
const jh = {
  interviews: [
    { company: 'Cassidy', title: 'Sales Engineer', start: '2026-12-14T15:00:00-05:00', end: '2026-12-14T15:15:00-05:00', location: 'https://meet.google.com/x' },
    { company: 'Acme', title: 'SE', start: '2026-12-18T11:00:00-05:00' },
    { company: 'Old Co', title: 'SE', start: '2026-12-01T11:00:00-05:00' },
    { company: 'Booky', title: 'SE', needsBooking: true },
  ],
  runs: [{ at: '2026-12-14T12:48:00Z' }],
  review: [],
  statusCounts: [{ status: 'applied', n: 4 }, { status: 'rejected', n: 2 }],
  events: [
    { at: '2026-12-14T03:00:00Z', to_status: 'rejected', company: 'Neural Co', title: 'SE' },
    { at: '2026-12-12T03:00:00Z', to_status: 'rejected', company: 'Too Old', title: 'SE' },
    { at: '2026-12-14T03:00:00Z', to_status: 'applied', company: 'Ignored', title: 'SE' },
  ],
  followUps: [{ company: 'Brex', title: 'SC', follow_up_at: '2026-12-10' }, { company: 'Later', title: 'SC', follow_up_at: '2026-12-30' }],
};

test('jobHuntView: today, past-day rejections, upcoming with prep, follow-ups', () => {
  const v = jobHuntView(jh, sheets, NOW);
  assert.deepEqual(v.todays.map((i) => i.company), ['Cassidy']);
  assert.equal(v.todays[0].prep.name, 'cassidy-ai-screen-prep');
  assert.deepEqual(v.upcoming.map((i) => i.company), ['Acme', 'Booky']);
  assert.equal(v.upcoming[0].prep, null);
  assert.deepEqual(v.moves.map((m) => m.company), ['Neural Co']);
  assert.deepEqual(v.followUps.map((f) => f.company), ['Brex']);
  assert.equal(v.stale, false);
  assert.equal(jobHuntView({ ...jh, runs: [] }, sheets, NOW).stale, true);
  assert.equal(jobHuntView(null, sheets, NOW), null);
});

test('findPrep matches company names loosely', () => {
  assert.equal(findPrep('Cassidy AI', sheets)?.name, 'cassidy-ai-screen-prep');
  assert.equal(findPrep('Clay', sheets), null);
});

test('buildBriefing renders all three sections offline and reports failed sources', async () => {
  const fetcher = async () => ({
    news: [{ source: 'AP', sourceId: 'ap', title: 'Earthquake in China', link: 'https://ap/1', rank: 0, published: NOW }],
    ai: [{ group: 'labs', sourceId: 'anthropic', source: 'Anthropic', title: 'Claude Opus 5 with MCP', link: 'https://an/1', published: NOW }],
    failed: [{ id: 'npr', name: 'NPR', error: 'HTTP 500' }],
    ok: 12,
    total: 13,
  });
  const b = await buildBriefing({ now: NOW, sources: SOURCES, fetcher, jobHuntLoader: async () => jh, sheets });
  assert.equal(b.date, '2026-12-14');
  assert.equal(b.data.interviews_today, 1);
  assert.deepEqual(b.data.sources_failed, ['npr']);
  for (const h of ['## Job hunt', '## General news', '## AI', '## SE talking points']) assert.ok(b.body.includes(h), h);
  assert.match(b.body, /prep: \[\[cassidy-ai-screen-prep\]\]/);
  assert.match(b.body, /Rejected: \*\*Neural Co\*\*/);
  assert.match(b.body, /failed: NPR/);
  assert.match(b.body, /⚠ \*\*no prep sheet yet\*\*/);
});

test('buildBriefing survives a missing job-hunt board', async () => {
  const fetcher = async () => ({ news: [], ai: [], failed: [], ok: 0, total: 0 });
  const b = await buildBriefing({ now: NOW, sources: {}, fetcher, jobHuntLoader: async () => null, sheets: [] });
  assert.match(b.body, /Job Hunt board not found/);
});

test('keepTalkingPoints preserves points Claude filled in earlier the same day', () => {
  const fresh = '## AI\n- x\n\n## SE talking points\n<!-- briefing:talking-points (filled in when the briefing runs through Claude) -->\n';
  const filled = '## AI\n- y\n\n## SE talking points\n- GPT-6.3 shipped: expect comparison questions.\n';
  assert.match(keepTalkingPoints(fresh, filled), /GPT-6\.3 shipped/);
  assert.equal(keepTalkingPoints(fresh, ''), fresh);
  assert.match(keepTalkingPoints(fresh, filled.replace(/\n/g, '\r\n')), /GPT-6\.3 shipped/); // edited on Windows
});

test('localDate uses the briefing time zone', () => {
  assert.equal(localDate(new Date('2026-12-15T03:00:00Z')), '2026-12-14');
});

test('settings: everything on by default; switches persist; bad names are refused', () => {
  const v = fs.mkdtempSync(path.join(os.tmpdir(), 'briefing-'));
  assert.deepEqual(readSettings(v), { jobHunt: true, news: true, ai: true });
  setSection(v, 'job-hunt', false);
  assert.deepEqual(readSettings(v), { jobHunt: false, news: true, ai: true });
  setSection(v, 'jobHunt', true);
  assert.equal(readSettings(v).jobHunt, true);
  assert.throws(() => setSection(v, 'sports', false), /unknown section/);
  assert.throws(() => setSection(v, 'news', 'no'), /true or false/);
  fs.writeFileSync(path.join(v, 'State', 'briefing-settings.json'), '{not json');
  assert.deepEqual(readSettings(v), { jobHunt: true, news: true, ai: true });
});

test('a section that is off is neither fetched nor read nor shown', async () => {
  let asked = null;
  const fetcher = async (s) => {
    asked = s;
    return { news: [{ source: 'AP', sourceId: 'ap', title: 'Earthquake in China', link: 'https://ap/1', rank: 0, published: NOW }], ai: [], failed: [], ok: 1, total: 1 };
  };
  let jobHuntRead = false;
  const b = await buildBriefing({
    now: NOW, sources: SOURCES, fetcher, sections: { jobHunt: false, news: true, ai: false },
    jobHuntLoader: async () => { jobHuntRead = true; return jh; }, sheets,
  });
  assert.deepEqual(asked.ai, []);
  assert.equal(asked.news.length, 1);
  assert.equal(jobHuntRead, false);
  assert.ok(!b.body.includes('## Job hunt') && !b.body.includes('## AI') && !b.body.includes('## SE talking points'));
  assert.ok(b.body.includes('## General news'));
  assert.match(b.body, /Off: Job hunt, AI/);
  assert.deepEqual(b.data.sections_off, ['job-hunt', 'ai']);
  assert.equal(b.data.interviews_today, undefined);
});

test('with only the job hunt on, no feed is fetched at all', async () => {
  let fetched = false;
  const b = await buildBriefing({
    now: NOW, sources: SOURCES, fetcher: async () => { fetched = true; }, sections: { jobHunt: true, news: false, ai: false },
    jobHuntLoader: async () => jh, sheets,
  });
  assert.equal(fetched, false);
  assert.match(b.body, /## Job hunt/);
});
