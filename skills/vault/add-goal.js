#!/usr/bin/env node
// Add a goal to a project's roadmap from the command line (used by the cheap "admin-brain-goal" agent).
//   node skills/vault/add-goal.js --list
//   node skills/vault/add-goal.js "<project>" "<goal text>" [--kind checkpoint|improvement] [--desc "<one line>"]
// Same code path as the HUD's "add goal" (addProjectGoal / setProjectGoalDescription).

import { getProjects, addProjectGoal, setProjectGoalDescription } from './vault.js';

function parseArgs(argv) {
  const out = { pos: [], kind: 'checkpoint', desc: '', list: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list') out.list = true;
    else if (a === '--kind') out.kind = argv[++i] || '';
    else if (a === '--desc') out.desc = argv[++i] || '';
    else out.pos.push(a);
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const projects = (await getProjects()).map((p) => p.name);
  if (args.list || args.pos.length < 2) {
    if (!args.list) console.error('usage: add-goal.js "<project>" "<goal>" [--kind checkpoint|improvement] [--desc "..."]');
    console.log(projects.join('\n'));
    process.exit(args.list ? 0 : 2);
  }
  const [project, goal] = args.pos;
  const match = projects.find((p) => p === project) || projects.find((p) => p.toLowerCase() === project.toLowerCase());
  if (!match) {
    console.error(`project not found: ${project}\nprojects:\n${projects.join('\n')}`);
    process.exit(1);
  }
  const r = addProjectGoal(match, goal, args.kind);
  if (!r.ok) { console.error(r.error); process.exit(1); }
  if (args.desc) {
    const d = setProjectGoalDescription(match, goal, args.desc);
    if (!d.ok) { console.error(`goal added, description failed: ${d.error}`); process.exit(1); }
  }
  console.log(`added to ${match}: ${goal}${args.kind === 'improvement' ? ' #improvement' : ''}${args.desc ? ' (+description)' : ''}`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
