import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanName, filePath, listFiles, readFile, saveFile, FilesError } from '../hud/files.js';
import { isAllowedRemote } from '../hud/remote.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ab-files-'));

test('cleanName accepts plain names and refuses path tricks', () => {
  assert.equal(cleanName('Jane Smith'), 'Jane Smith.md');
  assert.equal(cleanName('Jane Smith.md'), 'Jane Smith.md');
  for (const bad of ['', '../x', '..', 'a/b', 'a\\b', '.hidden', 'C:evil', 'x'.repeat(90), 'a..b'])
    assert.throws(() => cleanName(bad), FilesError, bad);
});

test('unknown folders are refused', () => {
  assert.throws(() => filePath(tmp(), 'Plans', 'x'), /unknown folder/);
  assert.throws(() => filePath(tmp(), '__proto__', 'x'), /unknown folder/);
});

test('create, list, read, save round trip', () => {
  const v = tmp();
  assert.deepEqual(listFiles(v, 'People'), []);
  const c = saveFile(v, 'People', 'Jane Smith', { create: true, date: '2026-12-14' });
  assert.match(c.body, /type: person/);
  assert.throws(() => saveFile(v, 'People', 'Jane Smith', { create: true }), /already exists/);
  const l = listFiles(v, 'People');
  assert.equal(l.length, 1); assert.equal(l[0].name, 'Jane Smith');
  const r = readFile(v, 'People', 'Jane Smith');
  const s = saveFile(v, 'People', 'Jane Smith', { body: 'hi', baseMtime: r.mtime });
  assert.equal(readFile(v, 'People', 'Jane Smith').body, 'hi');
  assert.ok(s.mtime);
  assert.throws(() => saveFile(v, 'People', 'Nobody', { body: 'x' }), /not found/);
});

test('save refuses when the file changed on disk', () => {
  const v = tmp();
  const c = saveFile(v, 'Research', 'Note', { create: true, date: '2026-12-14' });
  assert.throws(() => saveFile(v, 'Research', 'Note', { body: 'x', baseMtime: c.mtime - 10000 }), /changed on disk/);
});

test('phone may use the Files endpoints', () => {
  assert.ok(isAllowedRemote('GET', '/api/files'));
  assert.ok(isAllowedRemote('POST', '/api/file'));
  assert.ok(!isAllowedRemote('DELETE', '/api/file'));
});
