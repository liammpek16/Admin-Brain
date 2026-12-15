import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tempVault = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-brain-next-'));
process.env.ADMIN_BRAIN_VAULT = tempVault;

const { effectiveNext, getProjects, setProjectGoalDone } = await import('../skills/vault/vault.js');
const { focusToday } = await import('../skills/inbox/inbox.js');

const PROJECTS = path.join(tempVault, 'Projects');
const PLANS = path.join(tempVault, 'Plans');

function seed(next, stepsBody) {
  fs.rmSync(tempVault, { recursive: true, force: true });
  fs.mkdirSync(PROJECTS, { recursive: true });
  fs.mkdirSync(PLANS, { recursive: true });
  const nextLine = next == null ? '' : `next: '${next}'\n`;
  fs.writeFileSync(path.join(PROJECTS, 'demo.md'), `---\ntype: project\nname: Demo\nstatus: active\n${nextLine}---\n`);
  fs.writeFileSync(path.join(PLANS, 'demo-roadmap.md'),
    `---\ntype: plan\nkind: roadmap\nproject: Demo\n---\n\n## Steps\n${stepsBody}\n`);
}
test.after(() => fs.rmSync(tempVault, { recursive: true, force: true }));

test('an open noted goal is kept', () => {
  seed('Second', ['- [ ] First', '- [ ] Second'].join('\n'));
  assert.deepEqual(effectiveNext('Demo', 'Second'), { next: 'Second', source: 'note' });
});

test('a ticked noted goal moves on to the first open goal in roadmap order', () => {
  seed('Second', ['- [x] First', '- [x] Second', '- [ ] Third #improvement', '- [ ] Fourth'].join('\n'));
  assert.deepEqual(effectiveNext('Demo', 'Second'), { next: 'Third', source: 'roadmap' });
  assert.deepEqual(effectiveNext('Demo', 'second'), { next: 'Third', source: 'roadmap' }); // case-insensitive
});

test('a hand-written next that extends a ticked goal\'s text also moves on', () => {
  seed('x', ['- [x] Cassidy AI screening interview (2026-12-14) — prep sheet: [[prep]]', '- [ ] Follow up'].join('\n'));
  assert.deepEqual(effectiveNext('Demo', 'Cassidy AI screening interview (2026-12-14): prep company and questions'),
    { next: 'Follow up', source: 'roadmap' });
});

test('free-text next (not a roadmap goal) is kept as written', () => {
  seed('Define scope', '- [ ] Something');
  assert.deepEqual(effectiveNext('Demo', 'Define scope'), { next: 'Define scope', source: 'note' });
});

test('empty next falls back to the first open goal; all done gives none', () => {
  seed(null, ['- [x] A', '- [ ] B'].join('\n'));
  assert.deepEqual(effectiveNext('Demo', ''), { next: 'B', source: 'roadmap' });
  seed('A', ['- [x] A', '- [x] B'].join('\n'));
  assert.deepEqual(effectiveNext('Demo', 'A'), { next: '', source: 'none' });
});

test('ticking the noted goal in the HUD updates Focus with no note edit', async () => {
  seed('Ship it', ['- [ ] Ship it', '- [ ] Polish'].join('\n'));
  let [p] = await getProjects();
  assert.equal(p.next, 'Ship it');
  assert.equal(setProjectGoalDone('Demo', 'Ship it', true, '2026-12-15').ok, true);
  [p] = await getProjects();
  assert.equal(p.next, 'Polish');
  assert.equal(p.nextNoted, 'Ship it');
  assert.ok(focusToday([p], []).includes('Demo: Polish'));
});
