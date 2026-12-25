import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

test('performance flags are refused for the other categories', () => {
  for (const [category, ...flag] of [['accessibility', '--runs', '2'], ['best-practices', '--throttling', 'simulate'], ['best-practices', '--no-profile'], ['seo', '--runs', '2']]) {
    const { status, stderr } = cli('measure', 'http://localhost:1/', '--category', category, ...flag);
    assert.equal(status, 2);
    assert.match(stderr, /only applies to performance/);
  }
});

test('results from different categories are not compared, and old results count as performance', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'web-meter-'));
  t.after(() => rmSync(dir, { recursive: true }));
  for (const [label, summary] of [['old', {}], ['a11y', { category: 'accessibility' }]]) {
    mkdirSync(path.join(dir, label));
    writeFileSync(path.join(dir, label, 'summary.json'), JSON.stringify(summary));
  }
  const { status, stderr } = cli('compare', 'old', 'a11y', '--dir', dir);
  assert.equal(status, 2);
  assert.match(stderr, /"old" measured performance and "a11y" measured accessibility/);
});
