import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatBestPracticesComparison, formatBestPracticesSummary } from '../src/best-practices-format.js';
import { compareBestPractices, summarizeBestPractices } from '../src/best-practices.js';

const WEIGHTS = { deprecations: 5, 'errors-in-console': 1, 'image-size-responsive': 1, doctype: 1, 'paste-preventing-inputs': 3, 'inspector-issues': 1, 'csp-xss': 0, baseline: 0, 'js-libraries': 0 };
const INFORMATIVE = new Set(['csp-xss', 'baseline', 'js-libraries']);
const ORIGIN = 'http://localhost:3000';

/** One device's result. `failing` maps a check to its table rows; every other check passes unless overridden in `audits`. */
function run(device, failing = {}, { audits = {}, sourceMaps, scripts, url = `${ORIGIN}/`, ...lhr } = {}) {
  return {
    device,
    sourceMaps,
    scripts,
    lhr: {
      requestedUrl: url,
      finalDisplayedUrl: url,
      lighthouseVersion: '13.0.0',
      categories: { 'best-practices': { score: 0.5, auditRefs: Object.entries(WEIGHTS).map(([id, weight]) => ({ id, weight })) } },
      audits: Object.fromEntries(Object.keys(WEIGHTS).map((id) => [id, {
        id,
        title: `Title of ${id}`,
        score: failing[id] && !INFORMATIVE.has(id) ? 0 : 1,
        scoreDisplayMode: INFORMATIVE.has(id) ? 'informative' : 'binary',
        details: { items: failing[id] ?? [] },
        ...audits[id],
      }])),
      ...lhr,
    },
  };
}

const at = (file, line, bundle = 'index-AAAAAAAA.js') => ({
  type: 'source-location', url: `${ORIGIN}/assets/${bundle}`, line: 8, column: 40, ...(file ? { original: { file, line: line - 1, column: 0 } } : {}),
});
const error = (description, sourceLocation) => ({ source: 'exception', description, sourceLocation });
const image = (path, displayedSize) => ({
  url: `${ORIGIN}/dot.png`, displayedSize, actualSize: '50 x 50', expectedSize: '450 x 150', node: { path, selector: 'main > img', snippet: '<img src="/dot.png">' },
});
const summaryOf = (...args) => summarizeBestPractices([run('mobile', ...args)]);
const counts = (result, id) => {
  const rule = result.rules.find((r) => r.id === id);
  return rule && ['fixed', 'remaining', 'new', 'unverified'].map((status) => rule[status].length).join(' ');
};
const only = (summary) => summary.rules[0].elements;

test('findings point at the source, or at the served file without a source map', () => {
  const summary = summaryOf({
    deprecations: [{ value: 'Old API', source: at('../../src/App.jsx', 9) }],
    'errors-in-console': [error('Boom', at()), error('Failed to load', { type: 'source-location', url: `${ORIGIN}/favicon.ico`, line: 0, column: 0 })],
  });
  const report = formatBestPracticesSummary(summary);
  assert.match(report, /- Old API at `src\/App\.jsx:9`/);
  assert.match(report, /- Boom at `\/assets\/index-AAAAAAAA\.js:9:41`/);
  assert.match(report, /- Failed to load at `\/favicon\.ico`/);
});

test('looks up positions that Lighthouse left in the bundle', () => {
  const map = { version: 3, sources: ['../../src/Cart.jsx'], names: [], mappings: 'AAEA' };
  const place = { type: 'source-location', url: `${ORIGIN}/app.js`, line: 0, column: 5 };
  const [finding] = only(summaryOf({ 'errors-in-console': [error('NaN', place)] }, { sourceMaps: [{ scriptUrl: `${ORIGIN}/app.js`, map }] }));
  assert.deepEqual([finding.file, finding.line], ['src/Cart.jsx', 3]);
});

test('a repeated error is one finding, even if its message has a timestamp', () => {
  const summary = summaryOf({ 'errors-in-console': [error('Late 1798168165184', at('src/a.js', 1)), error('Late 1798168165999', at('src/a.js', 1))] });
  assert.equal(only(summary).length, 1);
  assert.match(formatBestPracticesSummary(summary), /\(2 times\)/);
});

test('page-wide failures and grouped issues are listed', () => {
  const summary = summaryOf({ 'inspector-issues': [{ issueType: 'Cookie', subItems: { items: [{ url: 'https://a.test/' }, { url: 'https://b.test/' }] } }] }, {
    audits: { doctype: { score: 0, explanation: 'No doctype', details: undefined } },
  });
  const byId = Object.fromEntries(summary.rules.map((rule) => [rule.id, rule.elements.map((e) => e.text)]));
  assert.deepEqual(byId, { doctype: ['No doctype'], 'inspector-issues': ['Cookie', 'Cookie'] });
});

test('unscored findings are kept apart, and lists that are not problems are left out', () => {
  const feature = (text, status) => ({ featureId: { text }, displayStatus: { status, displayString: status } });
  const summary = summaryOf({
    'csp-xss': [{ severity: 'Syntax', description: { type: 'code', value: 'scrip-src x' }, subItems: { items: [{ directive: 'scrip-src', description: 'Unknown directive' }] } }],
    baseline: [feature('new-thing', 'limited'), feature('old-thing', 'high')],
    'js-libraries': [{ name: 'React' }],
  });
  const report = formatBestPracticesSummary(summary);
  assert.match(report, /None of the scored checks failed[^]*do not affect the score[^]*new-thing, limited[^]*## Security headers[^]*scrip-src, Unknown directive, Syntax/);
  assert.doesNotMatch(report, /old-thing|js-libraries/);
});

test('warns about dev servers, local headers and checks that failed to run', () => {
  const broken = { audits: { doctype: { score: null, scoreDisplayMode: 'error', errorMessage: 'boom' } } };
  const local = summaryOf({ 'csp-xss': [{ description: 'No CSP' }] }, { ...broken, scripts: [{ url: `${ORIGIN}/@vite/client` }] }).warnings.join('\n');
  assert.match(local, /dev server[^]*doctype check failed to run on mobile \(boom\)[^]*security headers are the ones it sends/);
  assert.deepEqual(summaryOf({}, { url: 'https://example.com/' }).warnings, []);
});

test('a rebuild, moved lines and new timestamps do not make old findings look new', () => {
  const before = summaryOf({ 'errors-in-console': [error('Late 1798168165184', at('src/a.js', 5)), error('Boom', at(null, 0, 'index-AAAAAAAA.js'))] });
  const after = summaryOf({ 'errors-in-console': [error('Late 1798168169999', at('src/a.js', 7)), error('Boom', at(null, 0, 'index-BBBBBBBB.js'))] });
  assert.equal(counts(compareBestPractices(before, after), 'errors-in-console'), '0 2 0 0');
});

test('an image that was resized but still fails is remaining', () => {
  const before = summaryOf({ 'image-size-responsive': [image('1', '300 x 100'), image('2', '300 x 100')] });
  const after = summaryOf({ 'image-size-responsive': [image('1', '200 x 100')] });
  assert.equal(counts(compareBestPractices(before, after), 'image-size-responsive'), '1 1 0 0');
  // Adding a doctype or a wrapper changes the path of everything after it.
  const resized = image('9', '200 x 100');
  resized.node.snippet = '<img src="/dot.png" width="200">';
  assert.equal(counts(compareBestPractices(before, summaryOf({ 'image-size-responsive': [resized] })), 'image-size-responsive'), '1 1 0 0');
});

test('different errors are not mistaken for each other', () => {
  const before = summaryOf({ 'errors-in-console': [error('One', at('src/a.js', 5))] });
  const result = compareBestPractices(before, summaryOf({ 'errors-in-console': [error('Two', at('src/a.js', 5))] }));
  assert.equal(counts(result, 'errors-in-console'), '1 0 1 0');
  assert.match(formatBestPracticesComparison(result, 'a', 'b'), /## New\n### errors-in-console\n- Two[^]*## Fixed[^]*- One/);
});

test('a finding is not fixed if its check stopped running', () => {
  const before = summaryOf({ deprecations: [{ value: 'Old API', source: at('src/a.js', 1) }] });
  const after = summaryOf({}, { audits: { deprecations: { score: null, scoreDisplayMode: 'error', errorMessage: 'boom' } } });
  assert.equal(counts(compareBestPractices(before, after), 'deprecations'), '0 0 0 1');
});

const missing = (path) => error('Failed to load resource: 404', { type: 'source-location', url: `${ORIGIN}${path}`, line: 0, column: 0 });

test('similar findings are not merged', () => {
  const texts = (id, ...items) => only(summaryOf({ [id]: items })).length;
  assert.equal(texts('errors-in-console', missing('/img/product-red-shoes.png'), missing('/img/product-blue-shoes.png')), 2);
  assert.equal(texts('errors-in-console', missing('/api/orders/1000001'), missing('/api/orders/1000002')), 2);
  assert.equal(texts('errors-in-console', missing('/uploads/1712345678901.png'), missing('/uploads/1719999999999.png')), 2);
  assert.equal(texts('errors-in-console', missing('/api?t=1712345678901'), missing('/api?t=1719999999999')), 1);
  assert.equal(texts('inspector-issues', { issueType: 'Cookie', subItems: { items: [{ url: 'https://www.my-analytics.com/' }, { url: 'https://www.my-marketing.com/' }] } }), 2);
  const keys = (name) => error(`Each child needs a key.\n\nCheck the render method of \`${name}\`.`, at('client', 364));
  assert.equal(texts('errors-in-console', keys('Alpha'), keys('Beta')), 2);
  assert.equal(texts('deprecations', { value: 'Old API', source: at() }, { value: 'Old API', source: { ...at(), column: 90 } }), 2);
});

test('fixing one of two similar errors counts, and swapping them is not hidden', () => {
  const [red, blue] = [missing('/img/product-red-shoes.png'), missing('/img/product-blue-shoes.png')];
  const compared = (before, after) => compareBestPractices(summaryOf({ 'errors-in-console': before }), summaryOf({ 'errors-in-console': after }));
  const result = compared([red, blue], [blue]);
  assert.equal(counts(result, 'errors-in-console'), '1 1 0 0');
  assert.deepEqual(result.warnings, []);
  assert.equal(counts(compared([red], [blue]), 'errors-in-console'), '1 0 1 0');
});

test('recognises hashed file names from common bundlers', () => {
  for (const [a, b] of [
    ['index-DVXIsx2J.js', 'index-D5lsZN_f.js'], ['index.3f9a01bc.js', 'index.77b2c9de.js'],
    ['main.3f9a01bc.chunk.js', 'main.77b2c9de.chunk.js'], ['hero.3f9a01bc22aa.png', 'hero.77b2c9de90ff.png'],
    ['3f9a01bc22aa90ff.js', '77b2c9de90ff11ab.js'], ['app_page_tsx_3f9a01bc._.js', 'app_page_tsx_77b2c9de._.js'],
  ]) {
    const [before, after] = [a, b].map((name) => summaryOf({
      'errors-in-console': [error(`Boom\n    at x (${ORIGIN}/assets/${name}:1:2)`, at(null, 0, name)), missing(`/static/${name}`)],
    }));
    assert.equal(counts(compareBestPractices(before, after), 'errors-in-console'), '0 2 0 0', a);
  }
});

test('an image replaced by another that still fails is remaining', () => {
  const replaced = { ...image('1', '300 x 100'), url: `${ORIGIN}/other.png` };
  replaced.node.snippet = '<img src="/other.png">';
  const result = compareBestPractices(summaryOf({ 'image-size-responsive': [image('1', '300 x 100')] }), summaryOf({ 'image-size-responsive': [replaced] }));
  assert.equal(counts(result, 'image-size-responsive'), '0 1 0 0');
});

test('ordinary file names are not taken for hashes', () => {
  for (const [a, b] of [['icon-menuOpen.svg', 'icon-userEdit.svg'], ['hero-1920x1080.png', 'hero-1280x720p.png'], ['log-20260101.json', 'log-20260202.json']]) {
    const [before, after] = [a, b].map((name) => summaryOf({ 'errors-in-console': [missing(`/${name}`)] }));
    assert.equal(counts(compareBestPractices(before, after), 'errors-in-console'), '1 0 1 0', a);
  }
});

test('names the right place when one of two equal findings is fixed', () => {
  const old = (line) => ({ value: 'Old API', source: at('src/App.jsx', line) });
  const [rule] = compareBestPractices(summaryOf({ deprecations: [old(5), old(20)] }), summaryOf({ deprecations: [old(19)] })).rules;
  assert.deepEqual([rule.fixed.map((e) => e.line), rule.remaining.map((e) => e.line)], [[5], [19]]);
  const bundled = (column) => ({ value: 'Old API', source: { ...at(), column } });
  const [other] = compareBestPractices(summaryOf({ deprecations: [bundled(100), bundled(9000)] }), summaryOf({ deprecations: [bundled(8950)] })).rules;
  assert.deepEqual(other.fixed.map((e) => e.position), ['9:101']);
});

test('says whether the server is serving different code when nothing was fixed', () => {
  const before = summaryOf({ 'image-size-responsive': [image('1', '300 x 100')] });
  assert.match(compareBestPractices(before, before).warnings.join(), /Nothing changed/);
  assert.match(compareBestPractices(before, summaryOf({ 'image-size-responsive': [image('1', '200 x 80')] })).warnings.join(), /serving different code/);
});

test('a failing element is not described as the whole page', () => {
  const { node } = image('1');
  assert.match(formatBestPracticesSummary(summaryOf({ 'paste-preventing-inputs': [{ node: { ...node, snippet: '<input name="code">' } }] })), /- Found\n {2}- `<input name="code">`/);
});
