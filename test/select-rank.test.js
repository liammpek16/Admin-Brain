import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tempVault = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-brain-select-'));
process.env.ADMIN_BRAIN_VAULT = tempVault;
const { rankNextSteps } = await import('../skills/select/select.js');

const PROJECTS = path.join(tempVault, 'Projects');
const PLANS = path.join(tempVault, 'Plans');
const old = new Date(Date.now() - 90 * 86_400_000);

function project(name, fm, steps) {
  const file = path.join(PROJECTS, `${name}.md`);
  const lines = Object.entries(fm).map(([k, v]) => `${k}: ${typeof v === 'string' ? `'${v}'` : v}`);
  fs.writeFileSync(file, `---\ntype: project\nname: ${name}\n${lines.join('\n')}\n---\n`);
  if (fm.stale) fs.utimesSync(file, old, old);
  if (steps) fs.writeFileSync(path.join(PLANS, `${name}-roadmap.md`),
    `---\ntype: plan\nkind: roadmap\nproject: ${name}\n---\n\n## Steps\n${steps}\n`);
}
test.after(() => fs.rmSync(tempVault, { recursive: true, force: true }));

test('high priority always outranks med/low, however stale or flagged they are', async () => {
  fs.rmSync(tempVault, { recursive: true, force: true });
  fs.mkdirSync(PROJECTS, { recursive: true });
  fs.mkdirSync(PLANS, { recursive: true });
  project('Neglected', { status: 'active', priority: 'med', health: 'yellow', next: 'Old thing', stale: true });
  project('Fresh', { status: 'active', priority: 'high', next: 'Important thing' });
  project('Planned', { status: 'planned', priority: 'low', next: 'Someday' });
  const ranked = await rankNextSteps();
  assert.equal(ranked[0].project, 'Fresh');
  assert.ok(ranked.find((r) => r.project === 'Neglected').score > ranked[0].score, 'tier, not score, decides');
  // staleness is capped at +1.5 and not double-counted as an attention flag
  const n = ranked.find((r) => r.project === 'Neglected');
  assert.equal(n.parts.staleness, 1.5);
  assert.equal(n.parts.attention, 0);
});

test('life_plan boosts within a tier; human goals are never candidates', async () => {
  fs.rmSync(tempVault, { recursive: true, force: true });
  fs.mkdirSync(PROJECTS, { recursive: true });
  fs.mkdirSync(PLANS, { recursive: true });
  project('Plain', { status: 'active', priority: 'high', next: 'A' });
  project('Plan', { status: 'active', priority: 'high', next: 'B', life_plan: true });
  project('Gated', { status: 'active', priority: 'high' }, '- [x] Built it\n- [ ] M1 gate: a week of use (human)');
  const ranked = await rankNextSteps();
  assert.deepEqual(ranked.map((r) => r.project), ['Plan', 'Plain']);
  assert.equal(ranked[0].parts.lifePlan, 2);
});
