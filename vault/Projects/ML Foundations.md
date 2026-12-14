---
type: project
name: ML Foundations
status: active
health: green
priority: high
next: 'Day 2: Autograd from scratch'
started: '2026-11-26'
updated: '2026-12-14'
tags:
  - learning
  - career
repo: 'https://github.com/liammpek16/ml-foundations'
local_path: 'C:/Users/liamm/ml-foundations'
verify_cmd: uv run learn check
---

## Summary
A 2-week self-paced course for learning **PyTorch** and **TensorFlow/Keras**. It's educational only,
with no production goal. You build the same models in both frameworks (tensors -> autograd ->
training loops -> CNNs), then a Dota win-probability model (draft predictor -> live GRU curve),
deployed into the Dota Coach webapp.

## How it works
- Terminal tutor: `uv run learn today | check | hint | quiz | done` in the repo.
- `learn done` ticks the day's box in [[ml-foundations-roadmap]], moves `next`, and logs a session note.
- Claude acts as the tutor in that repo (see its CLAUDE.md). Days 6-14 exercises are written with Claude
  when you reach them.

## Now
Days 1-5 built and validated (exercises + autograders + hints + quizzes). Start with Day 1.

## Blockers
- none

> You own `health` · `priority` · `next`.
