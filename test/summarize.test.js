import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatSummary } from '../src/format.js';
import { summarize } from '../src/summarize.js';
import { makeLhr, request, summaryOf } from './helpers.js';

test('reports medians, ranges and the points each metric costs', () => {
  const { metrics } = summaryOf([4000, 9000, 4200, 4100, 4300]);
  assert.deepEqual(
    [metrics.lcp.median, metrics.lcp.min, metrics.lcp.max, metrics.lcp.rating, metrics.lcp.pointsLost],
    [4200, 4000, 9000, 'poor', 20],
  );
  assert.equal(metrics.fcp.pointsLost, 0);
});

test('takes evidence from the run closest to the medians', () => {
  const lhrs = [9000, 4200, 4000].map((lcp) => makeLhr({ values: { lcp } }));
  assert.equal(summarize(lhrs, null).representative, lhrs[1]);
});

test('says how the score compares with DevTools', () => {
  assert.match(formatSummary(summaryOf([2000])), /their scores will differ/);
  const configSettings = { formFactor: 'mobile', throttlingMethod: 'simulate' };
  assert.match(formatSummary(summaryOf([2000], { configSettings })), /as this run did/);
});

test('groups shipped JavaScript by package', () => {
  const leaf = (name, resourceBytes, unusedBytes) => ({ name, resourceBytes, unusedBytes });
  const audits = {
    'script-treemap-data': { details: { nodes: [{
      name: 'http://localhost:3000/app.js',
      children: [{ name: '../..', children: [
        { name: 'node_modules', children: [{ name: 'lodash/lodash.js', ...leaf('lodash/lodash.js', 700, 500) }, { name: '@a/b', children: [leaf('x.js', 50, 0), leaf('y.js', 50, 10)] }] },
        { name: 'src', children: [leaf('App.jsx', 30, 0)] },
      ] }],
    }] } },
  };
  assert.deepEqual(summaryOf([5000], { audits }).scripts, [
    { name: 'lodash', bytes: 700, unusedBytes: 500 },
    { name: '@a/b', bytes: 100, unusedBytes: 10 },
    { name: '(app code)', bytes: 30, unusedBytes: 0 },
  ]);
});

test('warns about dev builds, redirects, uncompressed responses and too few runs', () => {
  const warningsFor = (options, runs = 5) => summaryOf(Array(runs).fill(2000), options).warnings.join('\n');
  assert.equal(warningsFor({}), '');
  assert.match(warningsFor({ requests: [request('/@vite/client', 'Script', 10)] }), /development build/);
  assert.match(warningsFor({ finalDisplayedUrl: 'http://localhost:3000/login' }), /redirected/);
  assert.match(warningsFor({ requests: [request('/a.js', 'Script', 50_000)] }), /uncompressed/);
  assert.equal(warningsFor({ requests: [request('/a.js', 'Script', 50_000, 15_000)] }), '');
  assert.match(warningsFor({}, 3), /Only 3 run/);
});

test('a healthy page produces a short report', () => {
  const report = formatSummary(summaryOf([2000, 2000, 2000, 2000, 2000]));
  assert.doesNotMatch(report, /^## /m);
});
