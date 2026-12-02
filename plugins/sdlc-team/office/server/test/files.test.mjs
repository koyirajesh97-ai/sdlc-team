import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { localEntry, readLogWindow } from '../files.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdlc-files-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('resolves ordinary entries in the workspace', (t) => {
  const root = fixture(t);
  const directory = fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  const file = path.join(directory, 'story.md');
  fs.writeFileSync(file, '# Story');
  assert.ok(localEntry(root, directory, 'directory'));
  assert.equal(localEntry(root, file, 'file').size, 7);
  assert.equal(localEntry(root, directory, 'file'), null);
  assert.equal(localEntry(root, path.join(root, 'absent'), 'file'), null);
});

test('retains the byte fragment of a partial UTF-8 line', (t) => {
  const root = fixture(t);
  const file = path.join(root, 'activity.jsonl');
  const text = Buffer.from('first\n{"title":"café"}\n');
  const split = text.indexOf(0xc3) + 1;
  fs.writeFileSync(file, text.subarray(0, split));
  const first = readLogWindow(root, file);
  assert.deepEqual(first.lines, ['first']);
  fs.appendFileSync(file, text.subarray(split));
  const second = readLogWindow(root, file, first.state);
  assert.equal(second.reset, false);
  assert.deepEqual(second.lines, ['{"title":"café"}']);
});

test('keeps recent complete lines after a large burst and detects rotation', (t) => {
  const root = fixture(t);
  const file = path.join(root, 'activity.jsonl');
  fs.writeFileSync(file, 'previous\n');
  const first = readLogWindow(root, file);
  fs.appendFileSync(file, 'x'.repeat(300 * 1024) + '\nlatest\n');
  const next = readLogWindow(root, file, first.state);
  assert.deepEqual(next.lines, ['latest']);
  assert.equal(next.reset, true);
  fs.renameSync(file, path.join(root, 'activity.old'));
  fs.writeFileSync(file, 'replacement\n');
  const rotated = readLogWindow(root, file, next.state);
  assert.equal(rotated.reset, true);
  assert.deepEqual(rotated.lines, ['replacement']);
});
