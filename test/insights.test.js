import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatSummary } from '../src/format.js';
import { request, summaryOf } from './helpers.js';

const origin = 'http://localhost:3000';
const failing = (id, details, rest = {}) => ({ [id]: { id, title: id, score: 0, details, ...rest } });
const evidenceOf = (details) => summaryOf([2000], { audits: failing('x', details) }).insights[0].evidence;

test('reports every failing insight, even one that only touches good metrics or names none', () => {
  const audits = {
    ...failing('a', {}, { metricSavings: { LCP: 0 } }),
    ...failing('b', {}),
    ...failing('passing', {}, { score: 1 }),
    ...failing('informative', {}, { score: null }),
  };
  const summary = summaryOf([2000], { audits });
  assert.deepEqual(summary.insights.map((insight) => insight.id), ['a', 'b']);
  assert.match(formatSummary(summary), /- a, affects LCP \[a\]\n- b \[b\]/);
});

test('leaves out metrics, which have their own table', () => {
  assert.deepEqual(summaryOf([9000]).insights, []);
});

test('lists an insight once: in its own section, or under "Also flagged" when that is left out', () => {
  const audits = failing('image-delivery-insight', {
    type: 'table', items: [{ url: `${origin}/a.png`, totalBytes: 20480, wastedBytes: 10240, node: { type: 'node', snippet: '<img>' } }],
  });
  const slow = formatSummary(summaryOf([9000], { audits }));
  assert.match(slow, /Oversized image .*estimated saving 10 KiB/);
  assert.doesNotMatch(slow, /Also flagged/);
  const fast = formatSummary(summaryOf([2000], { audits }));
  assert.match(fast, /Also flagged\n.*\n  - \/a\.png <img> \(estimated saving 10 KiB\)/);
});

test('names the files behind an insight and caps long lists', () => {
  const rows = [1, 2, 3, 4, 5].map((n) => ({ url: `${origin}/${n}.js`, wastedBytes: n * 1024 }));
  assert.deepEqual(evidenceOf({ type: 'table', items: rows }), [
    '/1.js (estimated saving 1 KiB)', '/2.js (estimated saving 2 KiB)', '/3.js (estimated saving 3 KiB)', 'and 2 more',
  ]);
  assert.deepEqual(evidenceOf({ type: 'list', items: [{ type: 'table', items: [
    { source: { type: 'source-location', url: `${origin}/a.js`, line: 9, column: 2 }, reflowTime: 42 },
  ] }] }), ['/a.js:10 (42 ms of forced layout)']);
  assert.deepEqual(evidenceOf({ type: 'checklist', items: {
    ok: { label: 'Fine', value: true }, bad: { label: 'Applies text compression', value: false },
  } }), ['Failed check: Applies text compression']);
});

test('follows the longest request chain', () => {
  const hop = (path, end, children = {}, isLongest = true) => ({ url: `${origin}${path}`, navStartToEndTime: end, isLongest, children });
  const tree = (chains) => ({ type: 'list', items: [
    { type: 'list-section', value: { type: 'network-tree', chains } },
    { type: 'list-section', value: { type: 'text', value: 'No origins were preconnected' } },
  ] });
  assert.deepEqual(evidenceOf(tree({ a: hop('/', 600, { b: hop('/a.js', 900, {}, false), c: hop('/a.css', 1300, { d: hop('/f.woff2', 2996) }) }) })), [
    'Longest chain: / (done at 600 ms) → /a.css (done at 1,300 ms) → /f.woff2 (done at 2,996 ms)',
  ]);
  const deep = Array.from({ length: 9 }, (_, i) => i).reduceRight((children, i) => ({ x: hop(`/${i}`, i, children) }), {});
  assert.match(evidenceOf(tree(deep))[0], /\/2 \(done at 2 ms\) → … 3 more … → \/6 /);
});

test('doubts a render-blocking estimate only when a script arrived between the file and first paint', () => {
  const at = (path, type, size, networkEndTime) => ({ ...request(path, type, size), networkEndTime });
  const reportWith = (scriptEnd, lcp = 9000) => formatSummary(summaryOf([lcp], {
    requests: [at('/', 'Document', 500, 500), at('/a.css', 'Stylesheet', 900, 1286), at('/app.js', 'Script', 5000, scriptEnd)],
    audits: {
      ...failing('render-blocking-insight', { type: 'table', items: [{ url: `${origin}/a.css`, totalBytes: 9216, wastedMs: 730.4 }] }),
      metrics: { id: 'metrics', score: 1, details: { items: [{ observedFirstContentfulPaint: 1876 }] } },
    },
  }));
  assert.match(reportWith(1731), /estimates a saving of 730 ms\n  - That is probably far too high/);
  assert.match(reportWith(2400), /estimates a saving of 730 ms/);
  assert.doesNotMatch(reportWith(2400), /far too high/);
  assert.match(reportWith(1731, 2000), /Also flagged[^]*far too high/);
  assert.doesNotMatch(reportWith(2400, 2000), /far too high/);
});
