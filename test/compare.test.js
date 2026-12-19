import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare } from '../src/compare.js';
import { request, summaryOf } from './helpers.js';

const rebuilt = { requests: [request('/', 'Document', 501)] };
const before = summaryOf([5000, 5100, 4900, 5050, 4950]);
const lcpVerdict = (values) => compare(before, summaryOf(values, rebuilt)).metrics.lcp.verdict;

test('consistent changes are called, in both directions', () => {
  assert.equal(lcpVerdict([3000, 3100, 2900, 3050, 2950]), 'improved');
  assert.equal(lcpVerdict([7000, 7100, 6900, 7050, 6950]), 'regressed');
});

test('a big but erratic change is inconclusive', () => {
  assert.equal(lcpVerdict([3000, 8000, 4000, 9000, 3500]), 'inconclusive');
});

test('a consistent but tiny change is not a change', () => {
  assert.equal(lcpVerdict([4880, 4870, 4860, 4850, 4840]), 'no change');
});

test('three runs a side can never confirm a change', () => {
  const result = compare(summaryOf([5000, 5001, 5002]), summaryOf([1000, 1001, 1002], rebuilt));
  assert.equal(result.metrics.lcp.verdict, 'inconclusive');
});

test('warns when the result cannot be trusted', () => {
  const warnings = (a, b) => compare(a, b).warnings.join('\n');
  const lcps = [5000, 5000, 5000, 5000, 5000];
  assert.equal(warnings(before, summaryOf(lcps, rebuilt)), '');
  assert.match(warnings(before, summaryOf(lcps)), /exactly the same files/);
  assert.match(warnings(before, summaryOf(lcps, { ...rebuilt, requestedUrl: 'http://localhost:3000/other' })), /Different pages/);
  assert.match(warnings(before, summaryOf(lcps, { ...rebuilt, configSettings: { formFactor: 'desktop', throttlingMethod: 'devtools' } })), /Different formFactor/);
  assert.match(warnings(before, summaryOf(lcps, { ...rebuilt, environment: { benchmarkIndex: 1500 } })), /slower/);
});
