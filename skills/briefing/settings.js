// Briefing section switches, kept in vault/State/briefing-settings.json:
//   { "sections": { "jobHunt": true, "news": true, "ai": true } }
// A missing file or key means ON. A section that is OFF is not fetched or read at all.
// Changed from the CLI (`npm run briefing -- --off job-hunt`) or the HUD's BRIEFING panel.

import fs from 'node:fs';
import path from 'node:path';

export const SECTIONS = [
  { key: 'jobHunt', cli: 'job-hunt', label: 'Job hunt' },
  { key: 'news', cli: 'news', label: 'General news' },
  { key: 'ai', cli: 'ai', label: 'AI' },
];

export const settingsFile = (vaultRoot) => path.join(vaultRoot, 'State', 'briefing-settings.json');

/** { jobHunt, news, ai } booleans; anything missing or unreadable counts as on. */
export function readSettings(vaultRoot) {
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(settingsFile(vaultRoot), 'utf8'))?.sections || {}; } catch {}
  return Object.fromEntries(SECTIONS.map((s) => [s.key, raw[s.key] !== false]));
}

/** Accepts a section key ("jobHunt") or its CLI name ("job-hunt"). Returns the key or null. */
export function sectionKey(name) {
  const s = SECTIONS.find((x) => x.key === name || x.cli === String(name).toLowerCase());
  return s ? s.key : null;
}

/** Turn one section on or off and persist it. Returns the new settings. */
export function setSection(vaultRoot, name, on) {
  const key = sectionKey(name);
  if (!key) throw new Error(`unknown section "${name}" (use ${SECTIONS.map((s) => s.cli).join(', ')})`);
  if (typeof on !== 'boolean') throw new Error('on must be true or false');
  const sections = { ...readSettings(vaultRoot), [key]: on };
  const file = settingsFile(vaultRoot);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ sections }, null, 2) + '\n', 'utf8');
  return sections;
}
