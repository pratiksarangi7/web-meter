import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findHotspots } from '../src/hotspots.js';
import { cleanSourcePath, createResolver, packageOf } from '../src/sources.js';

const URL_ = 'http://localhost/app.js';
const node = (id, parent, functionName, columnNumber, url = URL_) =>
  ({ id, parent, callFrame: { functionName, url, lineNumber: 0, columnNumber } });
const chunk = (nodes, samples, timeDeltas) =>
  ({ name: 'ProfileChunk', pid: 1, id: '0x1', args: { data: { cpuProfile: { nodes, samples }, timeDeltas } } });

const SOURCES = {
  10: { file: 'src/App.jsx', line: 4, name: 'App' },
  20: { file: 'src/lib/score.js', line: 9, name: 'score' },
  30: { file: 'node_modules/@scope/lib/index.js', line: 1, name: 'helper' },
};
const resolve = (_url, _line, column) => SOURCES[column] ?? null;

test('splits self time from total time, across chunks', () => {
  const { functions, packages, scriptMs } = findHotspots([
    chunk([node(1, undefined, '(root)', 0, ''), node(2, 1, 'a', 10), node(3, 2, 'b', 20)], [2, 3], [30_000, 50_000]),
    chunk([node(4, 2, 'c', 30)], [3, 4], [50_000, 40_000]),
  ], resolve);
  assert.equal(scriptMs, 170);
  assert.deepEqual(functions.map((f) => [f.name, f.selfMs, f.totalMs]), [['score', 100, 100], ['App', 30, 170]]);
  assert.deepEqual(packages, [{ name: '@scope/lib', selfMs: 40 }]);
});

test('recursion is counted once and native calls are charged to their caller', () => {
  const { functions } = findHotspots([
    chunk([node(1, undefined, 'a', 10), node(2, 1, 'a', 10), node(3, 2, 'sort', 0, '')], [2, 3], [50_000, 50_000]),
  ], resolve);
  assert.deepEqual(functions.map((f) => [f.name, f.selfMs, f.totalMs]), [['App', 100, 100]]);
});

test('falls back to bundle positions without source maps', () => {
  const { functions, mappedShare } = findHotspots([chunk([node(1, undefined, 'x', 5)], [1], [90_000])], () => null);
  assert.equal(mappedShare, 0);
  assert.deepEqual([functions[0].file, functions[0].line, functions[0].column], [URL_, 1, 6]);
});

test('resolver reads a source map and returns 1-based lines', () => {
  const map = { version: 3, sources: ['webpack://app/./src/a.js'], names: [], mappings: 'AAEA' };
  assert.deepEqual(createResolver([{ scriptUrl: URL_, map }, { scriptUrl: 'broken' }])(URL_, 0, 0),
    { file: 'src/a.js', line: 3, name: null });
  const indexed = { version: 3, sections: [{ offset: { line: 0, column: 0 }, map }] };
  assert.equal(createResolver([{ scriptUrl: URL_, map: indexed }])(URL_, 0, 0).file, 'src/a.js');
  assert.equal(createResolver(undefined)(URL_, 0, 0), null);
  assert.equal(createResolver([{ scriptUrl: URL_, map: { version: 3, mappings: 'AAAA' } }])(URL_, 0, 0), null);
});

test('source paths from common bundlers', () => {
  assert.equal(cleanSourcePath('../../src/App.jsx'), 'src/App.jsx');
  assert.equal(cleanSourcePath('webpack://_N_E/./src/app/page.tsx?abcd'), 'src/app/page.tsx');
  assert.equal(cleanSourcePath('turbopack:///[project]/src/app/page.tsx'), 'src/app/page.tsx');
  assert.equal(packageOf('node_modules/.pnpm/react@19/node_modules/react/index.js'), 'react');
  assert.equal(packageOf('src/App.jsx'), null);
});
