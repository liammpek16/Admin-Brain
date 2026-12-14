---
type: plan
kind: roadmap
created: '2026-10-08'
project: Novak
horizon: quarter
status: active
---

## Goal
Talk to Claude Code from anywhere in the room: say "Novak", give a command, hear the answer,
and answer Claude's questions and approvals by voice — with the Admin Brain as its memory.
Design and rationale: [[voice-claude-assistant-feasibility]].

## Steps
- [x] Feasibility study: architecture, hardware, toolboxes, learning plan, warnings
  - _Done 2026-10-08: GO. Decisions — PC bridge + thin Pi satellite; custom "Novak" wake word; code edits with spoken approval; start with Phase 0._
- [x] Phase 0: desk prototype on the PC — mic → faster-whisper → Claude Agent SDK session in the Admin Brain → Piper TTS through PC speakers
  - _Delivered 2026-10-08 ([voice-claude](https://github.com/liammpek16/voice-claude) `8b422d5`, `5fe30a5`): push-to-talk loop `uv run python -m desk.main`; Whisper small.en on the RTX 4070 (~0.35 s), Piper en_GB-alan voice, local intents, voice log in `vault/Voice/`. Fix: a stray `ANTHROPIC_API_KEY` overrode the subscription login, now ignored. Verified end to end by voice._
- [x] Phase 0: spoken clarifying questions + approvals via `can_use_tool` (speak options, parse spoken answer)
  - _Delivered 2026-10-08: `bridge/asker.py` + `bridge/policy.py`. Verified against real Claude: AskUserQuestion read aloud as numbered options, "option two" → Job Hunt; a write outside the vault asked "Should I allow it?" — "no" blocked it, "yeah go ahead" wrote it. Answers typed in place of speech here; the by-voice run is the Phase 0 gate._
- [x] Phase 0 gate: complete "what are my Dota Coach goals?" and answer one clarifying question entirely by voice
  - _Passed 2026-10-08 by voice (session transcript): Dota Coach goals read back; "add a goal to Dota Coach, ask me which section" → spoken AskUserQuestion answered "Roadmap steps"; "never mind, cancel that" and a spoken "no" to a git commit were both honoured. Phase 0 complete._
- [ ] Train the custom "Novak" wake word with openWakeWord (target ≤ 1 false trigger per evening of TV)
- [ ] Buy a far-field mic array with echo cancellation (ReSpeaker XVF3800-class) + small speaker for the existing Pi
- [x] Phase 1: Pi satellite — wake word, capture + Silero VAD, Piper TTS, streaming to the PC bridge (WebSocket/Wyoming)
  - _Done 2026-10-13: circuit built and working (confirmed by voice)._
- [x] Phase 2: Admin Brain voice skills — local router (brief/stop/repeat), speak-short rules, long output written to the vault, voice turns logged
  - _Delivered 2026-10-13 (voice-claude, branch phase2-voice-skills-and-policy): brief, "what's next for <project>", project count and time/date answered straight from the vault via skills/vault/vault.js — ~1 s, $0, no Claude call (brief was a ~$0.15 Claude call); fuzzy project names ("the job hunt", "voice project"); voice log now records mid-turn questions/answers and marks local turns; raw Claude errors spoken as actionable sentences; "project one" style answers. Verified live in text mode + 78 tests._
- [x] Phase 2: voice permission policy — repo code edits only after a spoken "yes"; push/delete/install always confirmed; never bypassPermissions
  - _Delivered 2026-10-13: PreToolUse hook enforces the policy on every tool call regardless of settings — destructive git/rm commands denied outright, push/commit/delete/install and edits outside the vault force a spoken yes; sees through `git -C <path>` options; a yes/no answer longer than 6 words no longer counts. Live-verified on a throwaway repo: `reset --hard` blocked without a prompt, `commit` asked and a spoken "no" refused it._
- [x] Phase 3: hardening — systemd + Windows service, auto-reconnect, "PC is offline" message, barge-in, announce when long tasks finish
  - _Built 2026-10-13 (voice-claude branch phase3-hardening), awaiting real-world check: Windows logon task + crash-restart supervisor (restart/backoff tested); "Still working: <step>" + "Done." on long turns (live-verified); Claude session auto-restart; Uno button box replug recovery; wake-word barge-in on desk + Pi (unit-tested, not yet tried by voice). Pi systemd/reconnect/"can't reach your PC" from Phase 1. Tick after a day of real use._
  - _Done 2026-10-13: working well in real use (confirmed by voice)._
- [x] Phase 4: voice quality — make Novak respond faster (lower wake-to-first-word latency, streamed TTS) and sound more natural/human (better or custom voice model)
  - _Description: make Novak respond faster (lower wake-to-first-word latency, streamed TTS) and sound more natural/human (better or custom voice model)_
  - _Built 2026-10-13 (branch phase4-extras): sentence-streamed speech (Piper first sound 0.11 s; Kokoro 0.9 s vs ~2 s); optional Kokoro-82M voice engine (NOVAK_TTS=kokoro). Measured: Claude default model 2–3 s per simple question, Sonnet/Haiku no faster, so the model stays. Voice picked 2026-10-13: Kokoro bm_george is now the default on the PC (falls back to Piper); Pi stays on Piper._
  - _Done 2026-10-13: working well in real use (confirmed by voice)._
- [x] Shorter spoken replies — Novak's answers should be brief and to the point, with detail left to the vault #improvement
  - _Description: reduce how much Novak says out loud; give the short answer first and only expand when asked_
  - _Merged 2026-10-13 (voice-claude#6, feature loop): replies are capped at about 30 words (`NOVAK_MAX_SPOKEN_WORDS`), cut at a sentence or clause break; the prompt asks for a one-sentence answer of at most 20 words; a local "more" command reads the rest at $0; project answers lead with "Next". Replaying the logs: median 46.5 → 22 words, p90 90 → 32. Verify: pass-with-notes, F1–F3 fixed. Tick after a real-world check by voice._
  - _Done 2026-10-13: confirmed working in real use (by voice)._
- [ ] LED ring states (listening / thinking / waiting for you) #improvement
  - _Built in Phase 1 (Uno sketch + Pi GPIO): idle/listening/thinking/speaking/waiting/error colours; awaits the hardware build._
- [x] Follow-up window: reply without the wake word for ~8 s after Novak speaks #improvement
  - _Built 2026-10-13 (branch phase4-extras): desk + Pi, NOVAK_FOLLOW_UP_SECONDS; not yet tried by voice._
  - _Done 2026-10-13: ticked by voice._
- [x] Speaker verification so only your voice can approve actions #improvement
  - _Built 2026-10-13: CAM++ voice embeddings (sherpa-onnx), profile from the wake-word recordings; held-out owner audio 0.48–0.79 vs other voices ≤0.20 (threshold 0.4). Live: another voice's "yes" over the bridge was refused. Owner acceptance not yet tried live._
  - _Done 2026-10-13: ticked by voice._
- [x] Daily voice-turn cap + usage tracking against subscription limits #improvement
  - _Delivered 2026-10-13: "how much have I used today?" answered locally from the voice log; NOVAK_DAILY_CLAUDE_TURNS (50) stops Claude-by-voice, local answers keep working. Tested._
- [ ] Phone fallback via Claude Code Remote Control #improvement
  - _Built 2026-10-13: `install-autostart.ps1 -Mode phone` keeps a Remote Control session in the Admin Brain for the Claude app; needs a one-time manual `claude remote-control` to accept prompts. Not yet tried._
- [x] improve reliability of detecting my voice #improvement
  - _Merged 2026-10-13 (voice-claude#5, feature loop): the speaker check refused the owner's own short "yes" (65% of 0.5 s clips score below 0.4). An unsure score (0.2–0.4) now gets one retry with a short sentence; every check is logged with its score and seconds of speech; new `enroll-live` and `calibrate` commands; silence cut-off raised from 0.8 to 1.2 s. Verify: pass-with-notes, no bypass found. Tick after a real-world check by voice._
  - _Done 2026-10-13: confirmed working in real use (by voice)._
- [ ] improve reliability for one-word sentences #improvement
- [x] stop saying "On it" after every command; make it more conversational instead #improvement
  - _Merged 2026-10-13 (voice-claude#7, feature loop): no fixed "On it." Quick Claude replies get no filler. Slower ones (over `NOVAK_ACK_AFTER_SECONDS`, 1.5 s) get one line saying what Claude is doing, or a varied "One sec." / "Let me check.". Verify: pass-with-notes, findings fixed, 148/148. Tick after a real-world check by voice._
  - _Done 2026-10-13: ticked by voice._
- [x] Fewer voice approvals: give Novak read access to the project repos (add_dirs from project notes) and auto-allow read-only git/gh inspection commands in the voice policy hook; commit/push/delete/install still ask #improvement
  - _Built 2026-10-13: [voice-claude#8](https://github.com/liammpek16/voice-claude/pull/8) (merged 2026-10-13, 86a76c1). Project repos readable without asking (add_dirs from local_path); read-only git/gh/node/Get-* inspection auto-allowed incl. pipes into filters and cd-chains; redirects, sub-expressions, script blocks and writes still ask; commit/push/delete/install still ask. 182 tests; live: branch/PR and repo-search questions ran with no prompt._
- [ ] research how to make an output for the novak bot #improvement
  - _Description: not sure what exactly this would look like but maybe could be included with a screen that is incorporated in the Pi setup. Ideally, this would display any docs that are necessary to preview. Open to advice from Claude about this._
- [ ] make Novak more conversational #improvement
  - _Description: Novak is very stagnant with the outputs. Ideally, we would do some research to make Novak talk like a real person, rather than just a few basic outputs. Maybe this includes training on some videos, or something more feasible._
  - _Built 2026-10-29 (voice-claude branch `auto/make-novak-more-conversational`, commit f61ed30, not pushed): research verdict — training on videos is the wrong lever (video cloning changes how the voice sounds, not what Novak says, and it needs consent-clean audio plus a GPU fine-tune); the stiffness came from the prompt ("no preamble, one 20-word sentence") and from fixed canned lines. Fix: (1) conversational `SPEECH_RULES` (contractions, a brief reaction, mood match, varied openers, occasional follow-up; word budget unchanged); (2) `bridge/phrasing.py` banks of equivalent wordings, never the same twice in a row, for acknowledgements, still-working, approvals (shorter on repeat), "more" hints, goodbye, brief/project answers; (3) small talk (Novak, hello, thanks, how are you, good morning/night) answered locally, instant and $0. 209 tests pass (+27); old-vs-new prompt on 5 sample questions shows warmer, shorter replies. Not heard by voice yet — tick after a real-world check. Next ideas if still stiff: Kokoro prosody tuning, backchannels while listening._
- [ ] Refactor Novak around Claude Code Remote Control: Novak becomes a voice layer that speaks Claude's replies to me and carries my voice in, outside the Claude app #improvement
  - _Description: idea noted 2026-12-14, to edit later. Remote Control now links a running Claude Code session on the PC to the Claude iPhone app (verified working 2026-12-14; full access to the Admin Brain and terminal from the phone). That covers much of what the Novak bridge was built for. Rethink Novak as a thin voice in/out for whatever Claude session is running (room, then phone + earbud), instead of maintaining its own Agent SDK session. Related to the open "Phone fallback via Claude Code Remote Control" goal._
- [ ] Make Novak a voice front-end to this Claude Code chat: the room device takes speech, sends it into the same Claude Code session you use on PC and phone, and speaks back a short voice-ready summary of the reply #feature
  - _Description: added 2026-12-14 (Liam). Keep the physical device in the room (shows details on screen, talks), but stop running its own separate brain. Flow: wake word, then speech-to-text on the Pi/bridge, then the text goes to the shared Claude Code session (Remote Control / the Admin Brain session), then Claude's full answer is condensed into a few spoken sentences, then Kokoro TTS on the Novak speaker. The full answer stays readable in the chat. Builds on the earlier "Refactor Novak around Claude Code Remote Control" idea. Open: how the bridge joins the session, what the screen shows, and how spoken approvals carry over._
- [ ] Auto-read the daily briefing aloud each morning #improvement
  - _Description: added 2026-12-14 (Liam). A scheduled task (~7:30 AM) compiles the Admin Brain daily briefing; Novak triggers on it and reads it aloud in Liam's room automatically, no prompt needed. Depends on the Admin Brain daily briefing feature (in progress)._
