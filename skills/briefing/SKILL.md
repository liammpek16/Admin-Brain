---
name: briefing
description: Daily briefing for Liam — job hunt (today's interviews, past-day rejections and invites, upcoming interviews with their prep sheets), top general news from AP/Reuters/BBC/NPR, and notable AI news framed for an AI-company Sales Engineer. Writes vault/Briefings/<date>.md. Use when Liam asks for his briefing, morning news, "what's happening today", or AI news.
---

# briefing

Builds the **daily briefing** and writes it to `vault/Briefings/<date>.md` (`type: briefing`).
The script is deterministic and $0: no LLM. It reads public RSS/Atom feeds and the Job Hunt
board's database read-only. It never reads or sends mail itself.

## Sections
0. **Today's focus** (one line at the top, not a section, and in the spoken script right after the
   greeting): the same list as the HUD's *Focus today*, from `focusToday()` in `skills/inbox` (each
   project's `next`, which the HUD's goal selection sets). The briefing only reuses that ranking and
   doesn't change its weights.
1. **Job hunt** — from the Job Hunt board (`../job-hunt/data/jobhunt.db`, read-only). The board's
   own Gmail sync (desktop scheduled task *Job hunt email sync*, 07:34 daily) classifies emails and
   puts interviews on Google Calendar; this section reads what it stored:
   - **Today:** interviews with time, join link and the matching prep sheet (`vault/Plans/*prep*.md`,
     matched by company name) — or a ⚠ when there is no prep sheet yet.
   - **Past 24 hours:** rejections, screen/interview invites, assessments, offers, ghosted jobs.
   - **Upcoming (14 days) & prep:** interviews, ones that still need booking, follow-ups due.
   - **Pipeline** counts and when the email sync last ran (⚠ if over a day old).
2. **General news** — AP, Reuters, BBC, NPR (the list agreed in `life-plan.md`, Pillar 2). The same
   story across outlets is grouped; stories covered by more outlets rank first. Top 8.
3. **AI** — Anthropic, OpenAI, Google DeepMind (labs); TechCrunch AI, The Verge AI (industry);
   Simon Willison, Import AI (analysis); Hacker News front page (AI stories only). Each item is
   tagged _model_, _agents/MCP_, _enterprise_ or _business_, with a one-line "why it matters for an
   SE" legend. Items already shown on an earlier day are skipped (`vault/State/briefing-seen.json`).
4. **SE talking points** — empty from the script; filled in when Claude runs the briefing (below).

Sources live in `sources.json`; edit that file to swap any of them.

## Reading and listening
- **HUD:** the BRIEFING panel on the projects tab shows the latest briefing, rendered. **▶ LISTEN**
  plays it as audio (on the phone too).
- **Spoken script:** each run also writes `Briefings/<date>.json` (the facts) and
  `Briefings/<date>-script.txt`: plain sentences for the ear, with no markdown or URLs, about 3–5
  minutes long. The script includes the talking points once they are filled in. Novak can read the
  same file aloud.
- **Audio:** `npm run briefing:audio` (or the first ▶ LISTEN of the day) turns the script into
  `Briefings/<date>-audio.wav` with Kokoro TTS, the same engine and voice as Novak (`bm_george`,
  via `C:\Users\liamm\voice-claude`'s Python and `desk/tts.py`). It runs locally, costs nothing,
  and takes about a minute for 4 minutes of speech. Audio is cached per day and remade only when
  the script changes. Env: `ADMIN_BRAIN_NOVAK_DIR`, `ADMIN_BRAIN_TTS_PYTHON`,
  `ADMIN_BRAIN_TTS_VOICE`, `ADMIN_BRAIN_TTS_SPEED`.

## Turning sections on and off
Each section (job hunt, news, AI) has a switch, saved in `vault/State/briefing-settings.json`
(missing = on). An off section is skipped entirely: no feed is fetched, the job-hunt board is not
read, and the note says what is off. AI off also drops the SE talking points.
```bash
npm run briefing -- --off job-hunt     # e.g. once the job search is over
npm run briefing -- --on job-hunt
npm run briefing -- --settings         # show what is on
```
Or use the switches in the HUD's **BRIEFING** panel (also on the phone).

## Usage
```bash
npm run briefing                  # write today's briefing
node skills/briefing/briefing.js --print   # ...and print it
```
It runs every morning at 07:45 as the Claude desktop scheduled task **Daily briefing**, after the
07:34 job-hunt email sync (see `docs/SCHEDULER.md`), and the Daily note links it. Readable on the phone in the HUD's
**Files → Briefings** tab. Briefings are git-ignored (they hold job-hunt details).

## When Claude runs it (adds the parts that need judgment)
1. Run `node skills/briefing/briefing.js --print`.
2. Optional, read-only: `list_events` on Google Calendar for today. If an interview on the calendar
   is missing from the Job hunt section, mention it to Liam (the email sync may not have seen it).
   Never create, change or respond to events, and never send, label or delete mail.
3. Replace the `<!-- briefing:talking-points ... -->` line in today's note with **3 bullets**: the AI
   items an AI-company Sales Engineer should be able to talk about today — what happened, and one
   line on how it comes up with a buyer (comparison questions, security objections, demo ideas).
   If an interview is today, tie one bullet to that company. Re-running the script keeps them.
4. Tell Liam, briefly: today's interviews (with prep status), any rejections, the top 3 headlines and
   the top AI item.

## API
```js
import { buildBriefing, topNews, pickAI, jobHuntView } from './skills/briefing/briefing.js';
```
Env: `ADMIN_BRAIN_VAULT` (vault path), `ADMIN_BRAIN_JOBHUNT_DB` (board database),
`ADMIN_BRAIN_TZ` (default `America/New_York`).
