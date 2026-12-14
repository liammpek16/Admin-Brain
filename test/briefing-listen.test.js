import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { speakable, sentence, buildScript, talkingPoints, words, writeScript, scriptPath, list, WORDS } from '../skills/briefing/script.js';
import { renderBriefingHtml } from '../skills/briefing/render.js';
import { ensureAudio, startAudioJob, audioStatus, _jobPromise, audioPath } from '../skills/briefing/audio.js';
import { briefingFacts } from '../skills/briefing/briefing.js';
import { latestBriefingDate, briefingView, sendBriefingAudio } from '../hud/briefing.js';

const facts = {
  date: '2026-12-14',
  sections: { jobHunt: true, news: true, ai: true },
  jobHunt: {
    todays: [{ company: 'Cassidy', title: 'Sales Engineer', start: '2026-12-14T15:00:00-05:00', prep: 'cassidy-ai-screen-prep' }],
    upcoming: [{ company: 'Acme', title: 'SE', start: '2026-12-17T11:30:00-05:00', prep: null }, { company: 'Booky', title: 'SE', needsBooking: true }],
    moves: [{ status: 'rejected', company: 'Neural Co', title: 'SE' }, { status: 'ghosted', company: 'PhysicsX' }, { status: 'ghosted', company: 'Snowflake' }],
    followUps: 2,
    counts: { applied: 13, screening: 1, rejected: 9 },
    stale: false,
  },
  news: Array.from({ length: 8 }, (_, i) => ({ title: `Headline number ${i} about world events today - AP News`, source: i % 2 ? 'BBC' : 'AP', outlets: i ? ['AP'] : ['AP', 'BBC', 'NPR'] })),
  ai: {
    labs: [{ title: 'Introducing GPT‑6.3 Astra', source: 'OpenAI' }],
    industry: [{ title: 'Claude users’ biggest request is AI safety', source: 'TechCrunch' }],
    analysis: [{ title: 'Agents & evals in practice', source: 'Simon Willison' }],
    community: [{ title: 'Ask HN: AI anxiety?', source: 'Hacker News', points: 200 }],
  },
};

test('speakable strips markdown, links, URLs and symbols', () => {
  assert.equal(speakable('**Bold** [link](https://x.y) see https://a.b/c — ok ⚠ [[cassidy-prep]]'), 'Bold link see, ok your prep sheet');
  assert.equal(speakable('Introducing GPT‑6.3 & more'), 'Introducing GPT 6.3 and more');
  assert.equal(sentence('No dot here'), 'No dot here.');
  assert.equal(sentence('Question?'), 'Question?');
  assert.equal(list(['A', 'B', 'C']), 'A, B and C');
});

test('buildScript reads like speech and covers every section', () => {
  const s = buildScript(facts, { talking: ['Point one.', 'Point two.', 'Point three.'] });
  assert.doesNotMatch(s, /https?:|\*\*|\[|\]|#|⚠/);
  assert.match(s, /^Good morning\. Here is your briefing for Monday, December 14\./);
  assert.match(s, /At 3 PM, Cassidy, Sales Engineer\. Your prep sheet is ready\./);
  assert.match(s, /Neural Co said no to the SE role\./);
  assert.match(s, /2 applications went quiet for thirty days and were marked ghosted: PhysicsX and Snowflake\./);
  assert.match(s, /Thursday at 11:30 AM, Acme, SE\. No prep sheet yet\./);
  assert.match(s, /Booky is waiting for you to book a time\./);
  assert.match(s, /The top story, covered by AP, BBC and NPR: Headline number 0/);
  assert.match(s, /From OpenAI: Introducing GPT 6\.3 Astra\./);
  assert.match(s, /Three talking points for today\. Point one\./);
  assert.match(s, /Good luck today\.$/);
});

test('buildScript stays within about 3-5 minutes and honours sections that are off', () => {
  const long = { ...facts, news: Array.from({ length: 8 }, (_, i) => ({ title: `${'very long headline words '.repeat(12)}${i}`, source: 'AP' })) };
  assert.ok(words(buildScript(long, { talking: ['x '.repeat(80)] })) <= WORDS.max + 120, 'shrinks long scripts');
  const off = buildScript({ ...facts, sections: { jobHunt: false, news: true, ai: false } });
  assert.doesNotMatch(off, /job hunt|In AI|talking points/i);
  assert.match(off, /Have a good day\.$/);
});

test('talkingPoints reads bullets and ignores the placeholder', () => {
  assert.deepEqual(talkingPoints('## SE talking points\n<!-- briefing:talking-points -->\n'), []);
  assert.deepEqual(talkingPoints('## AI\n- no\n\n## SE talking points\r\n- **One** thing\r\n- Two\r\n'), ['One thing.', 'Two.']);
});

test('briefingFacts is plain data and leaves out sections that are off', () => {
  const f = briefingFacts({ date: '2026-12-14', sections: { jobHunt: false, news: true, ai: true }, news: [{ lead: { title: 'T', source: 'AP' }, outlets: ['AP'] }], ai: { labs: [{ title: 'L', source: 'OpenAI', tags: ['model'] }] } });
  assert.equal(f.jobHunt, null);
  assert.deepEqual(f.news, [{ title: 'T', source: 'AP', outlets: ['AP'] }]);
  assert.deepEqual(f.ai.labs, [{ title: 'L', source: 'OpenAI', tags: ['model'] }]);
});

test('renderBriefingHtml escapes HTML, keeps only http(s) links, drops comments and images', () => {
  const h = renderBriefingHtml('- [x](https://a.b) <img src=x onerror=alert(1)> [bad](javascript:alert(1)) [[prep]]\n<!-- c -->\n![i](https://x/y.png)\n> [!tip] Why');
  assert.match(h, /<a href="https:\/\/a\.b" target="_blank" rel="noopener noreferrer">x<\/a>/);
  assert.match(h, /&lt;img/);
  assert.doesNotMatch(h, /javascript:|<img|<!--/);
  assert.match(h, /<strong>prep<\/strong>/);
  assert.match(h, /<strong>Why<\/strong>/);
});

const vault = () => {
  const v = fs.mkdtempSync(path.join(os.tmpdir(), 'listen-'));
  const dir = path.join(v, 'Briefings');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, '2026-12-14.json'), JSON.stringify(facts));
  fs.writeFileSync(path.join(dir, '2026-12-14.md'), "---\ntype: briefing\ngenerated: '2026-12-14T12:00'\n---\n# Daily briefing\n\n## SE talking points\n- First point\n");
  return v;
};
const fakeSynth = (calls) => async (text, out) => { calls.push(text); fs.writeFileSync(out, Buffer.from('RIFF0000WAVEfake')); };

test('writeScript writes the script file next to the briefing', () => {
  const v = vault();
  const file = writeScript(v, '2026-12-14');
  assert.equal(file, scriptPath(v, '2026-12-14'));
  assert.match(fs.readFileSync(file, 'utf8'), /First point\./);
  assert.throws(() => writeScript(v, '2026-12-13'), /run the briefing again/);
});

test('ensureAudio makes audio once per script and again only when the script changes', async () => {
  const v = vault();
  const calls = [];
  const a = await ensureAudio(v, '2026-12-14', { synth: fakeSynth(calls) });
  const b = await ensureAudio(v, '2026-12-14', { synth: fakeSynth(calls) });
  assert.equal(a.cached, false);
  assert.equal(b.cached, true);
  assert.equal(calls.length, 1);
  fs.appendFileSync(path.join(v, 'Briefings', '2026-12-14.md'), '- Second point\n');
  const c = await ensureAudio(v, '2026-12-14', { synth: fakeSynth(calls) });
  assert.equal(c.cached, false);
  assert.equal(calls.length, 2);
  await assert.rejects(ensureAudio(v, '../etc', { synth: fakeSynth(calls) }), /bad date/);
});

test('a failed synthesis leaves no audio behind and reports the error', async () => {
  const v = vault();
  const st = startAudioJob(v, '2026-12-14', { synth: async (t, out) => { fs.writeFileSync(out, 'half'); throw new Error('boom'); } });
  assert.equal(st.state, 'working');
  await _jobPromise('2026-12-14');
  assert.deepEqual(audioStatus(v, '2026-12-14'), { state: 'error', error: 'boom' });
  assert.equal(fs.existsSync(audioPath(v, '2026-12-14')), false);
  assert.equal(fs.existsSync(`${audioPath(v, '2026-12-14')}.part`), false);
  // A later job succeeds, and a cached day answers "ready" straight away.
  startAudioJob(v, '2026-12-14', { synth: fakeSynth([]) });
  await _jobPromise('2026-12-14');
  assert.deepEqual(startAudioJob(v, '2026-12-14', { synth: fakeSynth([]) }), { state: 'ready' });
});

test('HUD view picks today or the latest briefing and renders it', () => {
  const v = vault();
  assert.equal(latestBriefingDate(v, '2026-12-14'), '2026-12-14');
  assert.equal(latestBriefingDate(v, '2026-12-20'), '2026-12-14');
  assert.equal(latestBriefingDate(v, '2026-12-13'), null);
  const view = briefingView(v, '2026-12-15');
  assert.equal(view.isToday, false);
  assert.equal(view.listenable, true);
  assert.doesNotMatch(view.html, /Daily briefing/); // title line dropped; the panel header shows the date
  assert.match(view.html, /First point/);
});

function fakeRes() {
  const res = new PassThrough();
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.writeHead = (code, headers) => { res.code = code; res.headers = headers || {}; };
  res.body = () => Buffer.concat(chunks).toString();
  return res;
}

test('audio is streamed with Range support and only for valid dates', async () => {
  const v = vault();
  fs.writeFileSync(audioPath(v, '2026-12-14'), '0123456789');
  const full = fakeRes();
  sendBriefingAudio({ headers: {} }, full, v, '2026-12-14');
  await new Promise((r) => full.on('finish', r));
  assert.equal(full.code, 200);
  assert.equal(full.body(), '0123456789');
  const part = fakeRes();
  sendBriefingAudio({ headers: { range: 'bytes=2-5' } }, part, v, '2026-12-14');
  await new Promise((r) => part.on('finish', r));
  assert.equal(part.code, 206);
  assert.equal(part.headers['content-range'], 'bytes 2-5/10');
  assert.equal(part.body(), '2345');
  const bad = fakeRes();
  sendBriefingAudio({ headers: {} }, bad, v, '../../secret');
  assert.equal(bad.code, 400);
  const none = fakeRes();
  sendBriefingAudio({ headers: {} }, none, v, '2026-12-01');
  assert.equal(none.code, 404);
});

// ---- Today's focus (the HUD's Focus today list), woven in near the top ----
import { focusItems, focusLine, buildBriefing } from '../skills/briefing/briefing.js';
import { focusSentence } from '../skills/briefing/script.js';

const FOCUS = ['Dota Coach: Add 3D map terrain (trees, river) and camera control', 'Admin Brain: add descriptions to feature goals', 'Start Stock Analyzer: define scope'];

test('focusItems parses the Focus today strings', () => {
  assert.deepEqual(focusItems([...FOCUS, 'Triage: call the bank']).map((f) => [f.kind, f.project]), [
    ['next', 'Dota Coach'], ['next', 'Admin Brain'], ['start', 'Stock Analyzer'], ['triage', ''],
  ]);
});

test('the written briefing has a Today\'s focus line above the first section, not a section of its own', async () => {
  const fetcher = async () => ({ news: [], ai: [], failed: [], ok: 0, total: 0 });
  const b = await buildBriefing({
    now: new Date('2026-12-14T14:00:00Z'), sources: { news: [{ id: 'ap', name: 'AP' }] }, fetcher,
    jobHuntLoader: async () => null, sheets: [], focusLoader: async () => FOCUS,
  });
  const line = b.body.split('\n').find((l) => l.startsWith("**Today's focus:**"));
  assert.ok(line, 'focus line present');
  assert.match(line, /add 3D map terrain \(trees, river\) and camera control in \*\*Dota Coach\*\*, then add descriptions to feature goals in \*\*Admin Brain\*\*, then start \*\*Stock Analyzer\*\* \(define scope\)\./);
  assert.ok(b.body.indexOf(line) < b.body.indexOf('## '), 'comes before the first section');
  assert.doesNotMatch(b.body, /## (Today's )?focus/i);
  assert.equal(b.facts.focus.length, 3);
  assert.equal(focusLine([]), null);
});

test('a failing focus lookup never breaks the briefing', async () => {
  const b = await buildBriefing({
    now: new Date('2026-12-14T14:00:00Z'), sources: {}, fetcher: async () => ({}), jobHuntLoader: async () => null, sheets: [],
    focusLoader: async () => { throw new Error('vault unreadable'); }, sections: { jobHunt: true, news: false, ai: false },
  });
  assert.doesNotMatch(b.body, /Today's focus/);
});

test('the spoken script says today\'s focus right after the greeting', () => {
  const said = focusSentence(focusItems(FOCUS));
  assert.equal(said, "Today's focus: add 3D map terrain and camera control in Dota Coach, then add descriptions to feature goals in Admin Brain, and then start Stock Analyzer: define scope.");
  assert.equal(focusSentence([]), '');
  const s = buildScript({ ...facts, focus: focusItems(FOCUS.slice(0, 1)) });
  assert.match(s, /^Good morning\. Here is your briefing for Monday, December 14\. Today's focus: add 3D map terrain and camera control in Dota Coach\.\n\nFirst, your job hunt/);
});
