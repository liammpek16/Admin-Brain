// Spoken script for the daily briefing: plain sentences written for the ear, no markdown or URLs,
// about 3–5 minutes read aloud. Built from Briefings/<date>.json (the briefing's facts) plus the
// SE talking points in Briefings/<date>.md, and saved as Briefings/<date>-script.txt — the HUD's
// Listen button turns it into audio, and Novak can read the same file aloud.

import fs from 'node:fs';
import path from 'node:path';
import matter from 'gray-matter';

const TZ = process.env.ADMIN_BRAIN_TZ || 'America/New_York';
export const WPM = 150; // a calm news-reading pace
export const WORDS = { min: 450, max: 750 }; // 3–5 minutes

export const scriptPath = (vaultRoot, date) => path.join(vaultRoot, 'Briefings', `${date}-script.txt`);

/** Strip markdown, links, URLs and symbols, and smooth text so a TTS voice reads it naturally. */
export function speakable(s) {
  return String(s || '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, 'your prep sheet')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\\([[\]|*_`])/g, '$1')
    .replace(/[*_`#>]/g, '')
    .replace(/[‐-–]/g, '-')
    .replace(/([A-Za-z])-(\d)/g, '$1 $2') // "GPT-6.3" → "GPT 6.3"
    .replace(/\s+—\s+/g, ', ')
    .replace(/&/g, ' and ')
    .replace(/[⚠✗↑·•→✓]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .trim();
}

/** End a phrase with exactly one full stop (keeps ? and !). */
export const sentence = (s) => {
  const t = speakable(s).replace(/[,;:\s]+$/, '');
  return !t ? '' : /[.!?]$/.test(t) ? t : `${t}.`;
};

export const words = (text) => (text.match(/\S+/g) || []).length;
export const minutes = (text) => words(text) / WPM;

const spokenTime = (iso) => {
  const t = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  return t.replace(':00', '');
};
const spokenDay = (iso) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long' }).format(new Date(iso));
const spokenDate = (date) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(`${date}T12:00:00Z`));

/** "A", "A and B", "A, B and C". */
export const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const plural = (n, one, many = `${one}s`) => `${n === 1 ? 'one' : n} ${n === 1 ? one : many}`;

/** The talking-point bullets Claude wrote into the note (none while it is still the placeholder). */
export function talkingPoints(noteBody) {
  const sec = (String(noteBody || '').replace(/\r\n/g, '\n').match(/## SE talking points\n([\s\S]*?)(?=\n## |$)/) || [])[1] || '';
  return sec.split('\n').filter((l) => /^\s*[-*]\s+/.test(l)).map((l) => sentence(l.replace(/^\s*[-*]\s+/, ''))).filter(Boolean);
}

function jobHuntParagraphs(jh) {
  const P = [];
  const role = (x) => (x.title && !/^\(/.test(x.title) ? `, ${speakable(x.title)}` : '');
  const prep = (x) => (x.prep ? 'Your prep sheet is ready.' : 'There is no prep sheet yet, so make one first.');
  if (jh.todays.length) {
    const lines = jh.todays.map((x) =>
      x.needsBooking
        ? `${speakable(x.company)}${role(x)}, still needs a time booked. ${prep(x)}`
        : `At ${spokenTime(x.start)}, ${speakable(x.company)}${role(x)}. ${prep(x)}`);
    P.push(`First, your job hunt. You have ${plural(jh.todays.length, 'interview')} today. ${lines.join(' ')}`);
  } else {
    P.push('First, your job hunt. No interviews today.');
  }

  const say = {
    rejected: (m) => `${speakable(m.company)} said no to the ${speakable(m.title)} role.`,
    screening: (m) => `${speakable(m.company)} invited you to a screen for ${speakable(m.title)}.`,
    interview: (m) => `${speakable(m.company)} invited you to interview for ${speakable(m.title)}.`,
    assessment: (m) => `${speakable(m.company)} sent an assessment for ${speakable(m.title)}.`,
    offer: (m) => `${speakable(m.company)} made you an offer for ${speakable(m.title)}!`,
  };
  const moves = jh.moves.filter((m) => say[m.status]).map((m) => say[m.status](m));
  const ghosted = jh.moves.filter((m) => m.status === 'ghosted').map((m) => speakable(m.company));
  const past = [];
  if (moves.length) past.push(`In the past day: ${moves.join(' ')}`);
  else past.push('No rejections or new invites in the past day.');
  if (ghosted.length)
    past.push(`${ghosted.length === 1 ? 'One application' : `${ghosted.length} applications`} went quiet for thirty days and ${ghosted.length === 1 ? 'was' : 'were'} marked ghosted: ${list(ghosted)}.`);
  P.push(past.join(' '));

  const next = [];
  for (const x of jh.upcoming.slice(0, 4)) {
    next.push(x.needsBooking
      ? `${speakable(x.company)} is waiting for you to book a time.`
      : `${spokenDay(x.start)} at ${spokenTime(x.start)}, ${speakable(x.company)}${role(x)}. ${x.prep ? 'Prep sheet ready.' : 'No prep sheet yet.'}`);
  }
  if (jh.followUps) next.push(`${jh.followUps === 1 ? 'One follow-up is' : `${jh.followUps} follow-ups are`} due.`);
  const c = jh.counts || {};
  const pipe = [['applied', 'applied'], ['screening', 'in screening'], ['interview', 'interviewing'], ['offer', 'with an offer']]
    .filter(([k]) => c[k]).map(([k, label]) => `${c[k]} ${label}`);
  if (pipe.length) next.push(`Your pipeline: ${list(pipe)}.`);
  if (jh.stale) next.push('Heads up: the email sync has not run in over a day, so this may be behind.');
  if (next.length) P.push(`${jh.upcoming.length ? 'Coming up. ' : ''}${next.join(' ')}`);
  return P;
}

function newsParagraph(news, n) {
  if (!news.length) return null;
  const items = news.slice(0, n).map((s, i) => {
    const h = sentence(s.title);
    if (i === 0 && s.outlets?.length >= 3) return `The top story, covered by ${list(s.outlets)}: ${h}`;
    // Vary the lead-in so a run of headlines doesn't sound like a list.
    return [`${s.source} reports: ${h}`, `From ${s.source}: ${h}`, `Also, ${s.source}: ${h}`][i % 3];
  });
  return `Now the news. ${items.join(' ')}`;
}

function aiParagraph(ai, n) {
  if (!ai) return null;
  const parts = [];
  for (const i of (ai.labs || []).slice(0, n.labs)) parts.push(`From ${i.source}: ${sentence(i.title)}`);
  for (const i of (ai.industry || []).slice(0, n.industry)) parts.push(`${i.source}: ${sentence(i.title)}`);
  for (const i of (ai.analysis || []).slice(0, n.analysis)) parts.push(`${i.source} writes: ${sentence(i.title)}`);
  for (const i of (ai.community || []).slice(0, n.community)) parts.push(`On Hacker News: ${sentence(i.title)}`);
  return parts.length ? `In AI. ${parts.join(' ')}` : 'In AI, nothing new since yesterday.';
}

/** "Create the template" → "create the template"; acronyms and names like "M0" or "HUD" are left alone. */
export const lowerFirst = (s) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** "Today's focus: X in Dota Coach, then Y in Admin Brain, and then start Z." (from the HUD's Focus today). */
export function focusSentence(focus = []) {
  // For the ear: drop (asides), read "+" as "and", "a/b" as "a b", soften inner colons, lower-case
  // the first word mid-sentence (unless it is an acronym like "M0" or "HUD").
  const short = (t) =>
    lowerFirst(speakable(String(t).replace(/\s*\([^)]*\)/g, '').replace(/\s*\+\s*/g, ' and ').replace(/(\w)\/(\w)/g, '$1 $2').replace(/:\s+/g, ', ')))
      .replace(/[.!?]+$/, '');
  const phrase = (f) =>
    f.kind === 'triage' ? `sort out ${short(f.task)}`
      : f.kind === 'start' ? `start ${speakable(f.project)}: ${short(f.task)}`
      : f.kind === 'next' ? `${short(f.task)} in ${speakable(f.project)}`
      : short(f.task);
  const parts = focus.map(phrase).filter(Boolean);
  if (!parts.length) return '';
  const joined = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', then ')}, and then ${parts[parts.length - 1]}`;
  return `Today's focus: ${joined}.`;
}

/** Build the script, sized to about 3–5 minutes by adding or dropping news and AI items. */
export function buildScript(facts, { talking = [] } = {}) {
  const sections = facts.sections || { jobHunt: true, news: true, ai: true };
  const n = { news: 5, labs: 3, industry: 2, analysis: 1, community: 1 };
  const assemble = () => {
    const P = [`Good morning. Here is your briefing for ${spokenDate(facts.date)}. ${focusSentence(facts.focus)}`.trim()];
    if (sections.jobHunt && facts.jobHunt) P.push(...jobHuntParagraphs(facts.jobHunt));
    if (sections.news) P.push(newsParagraph(facts.news || [], n.news));
    if (sections.ai) {
      P.push(aiParagraph(facts.ai, n));
      if (talking.length) P.push(`${talking.length === 3 ? 'Three' : talking.length} talking points for today. ${talking.join(' ')}`);
    }
    const interviewToday = sections.jobHunt && facts.jobHunt?.todays?.length;
    P.push(interviewToday ? "That's your briefing. Good luck today." : "That's your briefing. Have a good day.");
    return P.filter(Boolean).join('\n\n');
  };
  let text = assemble();
  // Too long: drop the least important items first. Too short: add news, then more AI.
  const shrink = [['community', 0], ['analysis', 0], ['industry', 1], ['news', 4], ['labs', 2], ['news', 3]];
  for (const [k, v] of shrink) { if (words(text) <= WORDS.max) break; n[k] = Math.min(n[k], v); text = assemble(); }
  const grow = [['news', 6], ['news', 7], ['news', 8], ['industry', 3], ['labs', 4], ['analysis', 2]];
  for (const [k, v] of grow) { if (words(text) >= WORDS.min) break; n[k] = Math.max(n[k], v); text = assemble(); }
  return text;
}

/** Read the briefing's facts + note and write Briefings/<date>-script.txt. Returns the file path. */
export function writeScript(vaultRoot, date) {
  const dir = path.join(vaultRoot, 'Briefings');
  const factsFile = path.join(dir, `${date}.json`);
  if (!fs.existsSync(factsFile)) throw new Error(`No briefing data for ${date} — run the briefing again (npm run briefing).`);
  const facts = JSON.parse(fs.readFileSync(factsFile, 'utf8'));
  const note = path.join(dir, `${date}.md`);
  const body = fs.existsSync(note) ? matter(fs.readFileSync(note, 'utf8')).content : '';
  const file = scriptPath(vaultRoot, date);
  fs.writeFileSync(file, `${buildScript(facts, { talking: talkingPoints(body) })}\n`, 'utf8');
  return file;
}
