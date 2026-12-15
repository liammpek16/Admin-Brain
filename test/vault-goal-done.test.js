import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tempVault = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-brain-done-'));
process.env.ADMIN_BRAIN_VAULT = tempVault;

const { projectGoals, setProjectGoalDone } = await import('../skills/vault/vault.js');
const { isAllowedRemote } = await import('../hud/remote.js');

const PROJECTS = path.join(tempVault, 'Projects');
const PLANS = path.join(tempVault, 'Plans');

function seed(stepsBody, extraPlan = null) {
  fs.rmSync(tempVault, { recursive: true, force: true });
  fs.mkdirSync(PROJECTS, { recursive: true });
  fs.mkdirSync(PLANS, { recursive: true });
  fs.writeFileSync(path.join(PROJECTS, 'demo.md'), `---\ntype: project\nname: Demo\n---\n`);
  fs.writeFileSync(path.join(PLANS, 'demo-roadmap.md'),
    `---\ntype: plan\nkind: roadmap\nproject: Demo\n---\n\n## Steps\n${stepsBody}\n\n## Risks\n- none\n`);
  if (extraPlan) {
    fs.writeFileSync(path.join(PLANS, 'demo-second.md'),
      `---\ntype: plan\nkind: roadmap\nproject: Demo\n---\n\n## Steps\n${extraPlan}\n`);
  }
}
const planText = (f = 'demo-roadmap.md') => fs.readFileSync(path.join(PLANS, f), 'utf8');
const doneOf = (t) => projectGoals('Demo').find((g) => g.text === t)?.done;
test.after(() => fs.rmSync(tempVault, { recursive: true, force: true }));

test('ticking flips only the checkbox and adds a dated HUD note under the goal', () => {
  seed([
    '### M1',
    '- [ ] Ship it — near · high #improvement',
    '  - _Description: the thing._',
    '### M2',
    '- [ ] Other',
  ].join('\n'));
  assert.equal(setProjectGoalDone('Demo', 'Ship it', true, '2026-12-15').ok, true);
  assert.equal(doneOf('Ship it'), true);
  assert.equal(doneOf('Other'), false);
  const body = planText();
  // meta + kind tag kept; note goes after the description, before the next heading
  assert.match(body, /- \[x\] Ship it — near · high #improvement\n  - _Description: the thing\._\n  - _Done 2026-12-15 \(ticked in HUD\)\._\n### M2/);
  assert.match(body, /## Risks\n- none/);
});

test('reopening removes only the HUD note and keeps hand-written notes', () => {
  seed([
    '- [x] Built thing',
    '  - _Built 2026-10-19: by hand._',
    '  - _Done 2026-12-15 (ticked in HUD)._',
  ].join('\n'));
  assert.equal(setProjectGoalDone('Demo', 'Built thing', false).ok, true);
  assert.equal(doneOf('Built thing'), false);
  const body = planText();
  assert.match(body, /- \[ \] Built thing\n  - _Built 2026-10-19: by hand\._\n/);
  assert.doesNotMatch(body, /ticked in HUD/);
});

test('tick then undo restores the original file exactly', () => {
  seed(['- [ ] A', '  - _Description: x._', '- [ ] B'].join('\n'));
  const before = planText();
  assert.equal(setProjectGoalDone('Demo', 'A', true).ok, true);
  assert.equal(setProjectGoalDone('Demo', 'A', false).ok, true);
  assert.equal(planText(), before);
});

test('finds the goal in any of the project\'s plan notes', () => {
  seed('- [ ] First', '- [ ] In second plan');
  assert.equal(setProjectGoalDone('Demo', 'In second plan', true, '2026-12-15').ok, true);
  assert.match(planText('demo-second.md'), /- \[x\] In second plan\n  - _Done 2026-12-15/);
  assert.equal(planText().includes('[x]'), false);
});

test('guards: unknown goal, same state, bad input — no write', () => {
  seed(['- [ ] Open one', '- [x] Done one'].join('\n'));
  const before = planText();
  assert.equal(setProjectGoalDone('Demo', 'Nope', true).ok, false);
  assert.equal(setProjectGoalDone('Demo', 'Open one', false).ok, false);
  assert.equal(setProjectGoalDone('Demo', 'Done one', true).ok, false);
  assert.equal(setProjectGoalDone('Demo', 'Open one', 'yes').ok, false);
  assert.equal(setProjectGoalDone('Nobody', 'Open one', true).ok, false);
  assert.equal(planText(), before);
});

test('the phone may tick goals', () => {
  assert.equal(isAllowedRemote('POST', '/api/project/goal-done'), true);
});
