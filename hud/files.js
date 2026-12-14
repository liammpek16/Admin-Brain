// Files tab: list, read, create and save plain Markdown notes in a FIXED set of vault folders.
// No paths come from the client — only a folder key from FOLDERS and a bare file name, which is
// checked against SAFE_NAME and then confirmed to resolve inside that folder.

import fs from 'node:fs';
import path from 'node:path';

// key -> vault sub-folder. People notes stay on this PC (vault/People/ is in .git/info/exclude).
export const FOLDERS = { People: 'People', Research: 'Research', Inbox: 'Inbox', Briefings: 'Briefings' };

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9 _.,'()&-]{0,79}$/;
const MAX_BODY = 512 * 1024;

export class FilesError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function folderDir(vaultRoot, key) {
  if (!Object.prototype.hasOwnProperty.call(FOLDERS, key)) throw new FilesError(400, 'unknown folder');
  return path.join(vaultRoot, FOLDERS[key]);
}

// "Jane Smith" or "Jane Smith.md" -> "Jane Smith.md"; anything path-like or odd is refused.
export function cleanName(name) {
  const base = String(name || '').trim().replace(/\.md$/i, '').trim();
  if (!SAFE_NAME.test(base) || base.includes('..')) throw new FilesError(400, 'use letters, numbers, spaces and . , \' ( ) & - _ only');
  return `${base}.md`;
}

export function filePath(vaultRoot, key, name) {
  const dir = folderDir(vaultRoot, key);
  const file = path.resolve(dir, cleanName(name));
  if (path.dirname(file) !== path.resolve(dir)) throw new FilesError(400, 'bad file name');
  return file;
}

export function listFiles(vaultRoot, key) {
  const dir = folderDir(vaultRoot, key);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md') && !d.name.startsWith('.'))
    .map((d) => {
      const full = path.join(dir, d.name);
      const st = fs.statSync(full);
      const text = fs.readFileSync(full, 'utf8');
      return { name: d.name.replace(/\.md$/i, ''), mtime: st.mtimeMs, size: st.size, search: text.slice(0, 4000).toLowerCase() };
    })
    .sort((a, b) => b.mtime - a.mtime);
}

export function readFile(vaultRoot, key, name) {
  const file = filePath(vaultRoot, key, name);
  if (!fs.existsSync(file)) throw new FilesError(404, 'not found');
  return { name: path.basename(file, '.md'), body: fs.readFileSync(file, 'utf8'), mtime: fs.statSync(file).mtimeMs };
}

export function starterBody(key, title, date) {
  if (key === 'People') {
    return `---\ntype: person\ncreated: ${date}\ntags: [person]\n---\n# ${title}\n\n## Who\n- Role / company:\n- Where we met:\n- Contact:\n\n## Notes\n- ${date}: \n\n## Follow-ups\n- [ ] \n`;
  }
  return `---\ncreated: ${date}\n---\n# ${title}\n\n`;
}

// create=true refuses to overwrite; create=false requires the file to exist. baseMtime (optional)
// refuses a save when the file changed on disk since it was opened (e.g. edited in Obsidian).
export function saveFile(vaultRoot, key, name, { body, create = false, baseMtime, date } = {}) {
  const file = filePath(vaultRoot, key, name);
  const exists = fs.existsSync(file);
  if (create && exists) throw new FilesError(409, 'a file with that name already exists');
  if (!create && !exists) throw new FilesError(404, 'not found');
  if (!create && baseMtime && Math.abs(fs.statSync(file).mtimeMs - baseMtime) > 1)
    throw new FilesError(409, 'changed on disk since you opened it: reload first');
  const title = path.basename(file, '.md');
  const text = create && body == null ? starterBody(key, title, date) : String(body ?? '');
  if (Buffer.byteLength(text) > MAX_BODY) throw new FilesError(413, 'file too large');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return { name: title, body: text, mtime: fs.statSync(file).mtimeMs };
}
