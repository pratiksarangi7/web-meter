import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { defaultResultsDir } from '../src/results-dir.js';

test('keeps results outside the project, in one place per repository', (t) => {
  const base = mkdtempSync(path.join(tmpdir(), 'web-meter-'));
  t.after(() => rmSync(base, { recursive: true }));
  const folder = (...parts) => {
    const dir = path.join(base, ...parts);
    mkdirSync(dir, { recursive: true });
    return dir;
  };
  folder('one', 'shop', '.git');
  folder('two', 'shop', '.git');
  const root = path.join(base, 'one', 'shop');
  const results = defaultResultsDir(root, '/home/me');

  assert.match(results, /^\/home\/me\/\.web-meter\/shop-[0-9a-f]{8}$/);
  assert.equal(defaultResultsDir(folder('one', 'shop', 'apps', 'web'), '/home/me'), results);
  assert.notEqual(defaultResultsDir(path.join(base, 'two', 'shop'), '/home/me'), results);
  assert.match(defaultResultsDir(folder('no-repo'), '/home/me'), /\/no-repo-[0-9a-f]{8}$/);
});
