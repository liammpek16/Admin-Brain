---
type: plan
kind: roadmap
created: '2026-11-26'
project: ML Foundations
horizon: month
status: active
---

## Goal
Get working fluency in PyTorch and TensorFlow/Keras (~1.5-2 hrs/day for 2 weeks). The end result is a
calibrated Dota win-probability model built in both frameworks and served from the Dota Coach webapp,
plus a capstone write-up for a portfolio. Boxes tick automatically when you run `learn done`.

## Steps
- [ ] Day 1: Setup + tensors (both frameworks)
- [ ] Day 2: Autograd + gradient descent by hand
- [ ] Day 3: The PyTorch training loop (Fashion-MNIST)
- [ ] Day 4: The Keras way - fit() + custom GradientTape loop
- [ ] Day 5: CNNs + debugging models
- [ ] Day 6: Real data - Dota draft dataset (leakage, time splits)
- [ ] Day 7: Draft win predictor in PyTorch (embeddings vs baseline)
- [ ] Day 8: Draft win predictor in Keras + framework comparison
- [ ] Day 9: Evaluation - AUC, calibration, regularization, sweeps
- [ ] Day 10: Sequence model - live win probability (GRU)
- [ ] Day 11: Interpretability - embedding maps, attribution
- [ ] Day 12: Deployment - export + /api/match/<id>/winprob in Dota Coach
- [ ] Day 13: Capstone write-up + framework memo
- [ ] Day 14: Buffer / stretch - transfer learning
