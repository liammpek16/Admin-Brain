---
name: select
description: Rank every project's next step and propose the single most important one as the "task of the day" (Plan 2, stage ①). Deterministic and inspectable — shows the full score breakdown so the pick is auditable — and writes a cycle note awaiting approval. Use to decide what to work on next across all projects. No LLM, $0.
---

# select

Scores each project's `next` step from signals the vault already derives and proposes the
top one, writing `vault/Cycles/<date>-<project>.md` (`type: cycle`, `status: awaiting-approval`).

## Candidates
Each project's next step (see `effectiveNext` in skills/vault/vault.js): its `next`, or — once that
goal is ticked done — the first open goal in its roadmap. Goals marked `(human)` (gates, checks only
Liam can close) are never proposed.

## Ranking
**Priority is a hard tier:** every high-priority project ranks above every med/low one. Med/low
projects are proposed only when no high-priority project is free. Within a tier, by score:

## Scoring (all weights 1.0 by default — tunable in select.js, plan_2 §9.4)
- **priority** — high 3 / med 2 / low 1
- **health** — blocked or red +3, yellow +1.5
- **staleness** — active projects only, up to +1.5 by `daysSince` (reached at 30d) — a nudge, not a driver
- **attention** — +2 for `needsAttention` flags not already scored above (e.g. high priority, not started)
- **stalled** — +1 if active with milestone progress < 25%
- **lifePlan** — +2 if the project note has `life_plan: true` (the 2027 plan)

## Usage
```bash
node skills/select/select.js        # or: npm run select
```
Prints the ranking + the proposed task, and writes the cycle note. **You approve** by
setting `status: approved` in the note (the human gate before ② REFINE). Deterministic —
re-running the same day updates the same note.
