import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatSeoComparison, formatSeoSummary } from '../src/seo-format.js';
import { compareSeo, summarizeSeo } from '../src/seo.js';

const WEIGHTS = { 'is-crawlable': 4, 'document-title': 1, 'meta-description': 1, 'link-text': 1, 'crawlable-anchors': 1, 'robots-txt': 1, 'image-alt': 1, hreflang: 1, canonical: 1, 'structured-data': 0 };
const ORIGIN = 'http://localhost:3000';

/** One device's result. `failing` maps a check to its table rows; every other check passes unless overridden in `audits`. */
function run(device, failing = {}, { audits = {}, url = `${ORIGIN}/`, ...artifacts } = {}) {
  return {
    device,
    ...artifacts,
    lhr: {
      requestedUrl: url,
      finalDisplayedUrl: url,
      lighthouseVersion: '13.0.0',
      categories: { seo: { score: 0.5, auditRefs: Object.entries(WEIGHTS).map(([id, weight]) => ({ id, weight })) } },
      audits: Object.fromEntries(Object.keys(WEIGHTS).map((id) => [id, {
        id,
        title: `Title of ${id}`,
        ...(id === 'structured-data' ? { score: null, scoreDisplayMode: 'manual' } : { score: failing[id] ? 0 : 1, scoreDisplayMode: 'binary' }),
        details: { items: failing[id] ?? [] },
        ...audits[id],
      }])),
    },
  };
}

const summaryOf = (...args) => summarizeSeo([run('mobile', ...args)]);
const node = (path, snippet, selector = 'main > a') => ({ type: 'node', path, selector, snippet });
const counts = (result, id) => {
  const rule = result.rules.find((r) => r.id === id);
  return rule && ['fixed', 'remaining', 'new', 'unverified'].map((status) => rule[status].length).join(' ');
};
const only = (summary) => summary.rules[0].elements;
const link = (href, text) => ({ href: `${ORIGIN}${href}`, text });
const anchor = (href, text, path, rel = '') => ({ ...link(href, text), rel, node: { devtoolsNodePath: path, selector: 'main > a', snippet: `<a href="${href}">` } });
const explained = (id, explanation) => ({ audits: { [id]: { score: 0, explanation, details: undefined } } });

test('says what blocks indexing, wherever it is set', () => {
  const report = formatSeoSummary(summaryOf({
    'is-crawlable': [
      { source: node('1', '<meta name="robots" content="noindex" />', 'head > meta') },
      { source: 'X-Robots-Tag: noindex' },
      { source: { type: 'source-location', url: `${ORIGIN}/robots.txt`, line: 1, column: 0 } },
    ],
  }, { robotsTxt: { content: 'User-agent: *\nDisallow: /' } }));
  assert.match(report, /- Robots meta tag\n {2}- `<meta name="robots" content="noindex" \/>`/);
  assert.match(report, /- Response header X-Robots-Tag: noindex/);
  assert.match(report, /- Disallow: \/ at `\/robots\.txt:2`/);
});

test('an HTML page in place of robots.txt is one finding, not one per line', () => {
  const items = ['<!doctype html>', '<html>', '</html>'].map((line, i) => ({ index: String(i + 1), line, message: 'Syntax not understood' }));
  const elements = only(summaryOf({ 'robots-txt': items }, { robotsTxt: { content: '<!doctype html>\n<html>\n</html>' } }));
  assert.equal(elements.length, 1);
  assert.match(elements[0].text, /HTML page/);
  const real = only(summaryOf({ 'robots-txt': [{ index: '3', line: ' foo', message: 'Syntax not understood' }] }, { robotsTxt: { content: 'a\nb\n foo' } }));
  assert.deepEqual([real[0].text, real[0].url, real[0].position], ['Syntax not understood: foo', '/robots.txt', '3']);
});

test('links are located in the page, each one once, skipping nofollow links that Lighthouse ignores', () => {
  const elements = only(summaryOf({ 'link-text': [link('/a', 'Read more'), link('/a', 'Read more')] }, {
    anchors: [anchor('/a', 'Read more', '0', 'nofollow'), anchor('/a', ' Read more ', '1'), anchor('/a', 'Read more', '2')],
  }));
  assert.deepEqual(elements.map((e) => [e.path, e.text, e.url]), [['1', '"Read more"', '/a'], ['2', '"Read more"', '/a']]);
});

test('hreflang links in the page and in headers both give their reasons', () => {
  const subItems = { items: [{ reason: 'Unexpected language code' }, { reason: 'Relative' }] };
  const elements = only(summaryOf({ hreflang: [{ source: node('1', '<link>'), subItems }, { source: 'Link: </fr>', subItems }] }));
  assert.deepEqual(elements.map((e) => [e.text, e.snippet]), [['Unexpected language code, Relative', '<link>'], ['Unexpected language code, Relative', 'Link: </fr>']]);
});

test('checks of the whole page are listed, with points lost on each device', () => {
  const audits = explained('meta-description', undefined);
  const summary = summarizeSeo([run('mobile', {}, audits), run('desktop', {}, audits)]);
  assert.deepEqual(summary.rules[0].pointsLost, { mobile: 8.3, desktop: 8.3 });
  assert.match(formatSeoSummary(summary), /Points lost: 8\.3 on mobile, 8\.3 on desktop\n- Applies to the whole page\n[^]*Needs a manual check\n- Title of structured-data/);
});

test('warns about a canonical link to another page, which Lighthouse passes', () => {
  const canonical = (href, source = 'head') => ({ links: [{ rel: 'canonical', source, href }], url: `${ORIGIN}/plants/` });
  const warned = (options) => /canonical link points to/.test(summaryOf({}, options).warnings.join());
  assert.equal(warned(canonical('https://shop.example/')), true);
  assert.equal(warned(canonical('https://shop.example/plants')), false);
  assert.equal(warned(canonical('https://shop.example/', 'body')), false);
  assert.equal(warned({ ...canonical('https://shop.example/'), ...explained('canonical', 'Bad') }), false);
});

test('passes on warnings about blocked bots, repeated descriptions, local servers and checks that did not run', () => {
  const audits = { 'is-crawlable': { warnings: ['bingbot is blocked'] }, hreflang: { score: null, scoreDisplayMode: 'error', errorMessage: 'boom' } };
  const text = summaryOf({}, { audits, metas: [{ name: 'description' }, { name: 'description' }] }).warnings.join('\n');
  assert.match(text, /more than one meta description[^]*is-crawlable: bingbot is blocked[^]*hreflang check failed to run on mobile \(boom\)[^]*local server/);
  assert.deepEqual(summaryOf({}, { url: 'https://example.com/' }).warnings, []);
});

test('compares findings one by one', () => {
  const page = (...anchors) => summaryOf({ 'link-text': anchors.map(({ href, text }) => ({ href, text: text.trim() })) }, { anchors });
  const before = page(anchor('/a', 'Read more', '1'), anchor('/b', 'Read more', '2'));
  const result = compareSeo(before, page(anchor('/b', 'Read more', '5')));
  assert.equal(counts(result, 'link-text'), '1 1 0 0');
  assert.match(formatSeoComparison(result, 'a', 'b'), /## Fixed[^]*- "Read more" at `\/a`/);
  // New wording that is just as vague is the same problem.
  assert.equal(counts(compareSeo(before, page(anchor('/a', 'Here', '1'), anchor('/b', 'Read more', '2'))), 'link-text'), '0 2 0 0');
  // The same wording on another link is another problem.
  assert.equal(counts(compareSeo(page(anchor('/a', 'Here', '1')), page(anchor('/z', 'Here', '9'))), 'link-text'), '1 0 1 0');
});

test('a page-wide check that still fails for another reason is remaining', () => {
  const before = summaryOf({}, explained('canonical', 'Is not an absolute URL (/x)'));
  assert.equal(counts(compareSeo(before, summaryOf({}, explained('canonical', 'Points to the root'))), 'canonical'), '0 1 0 0');
  assert.equal(counts(compareSeo(before, summaryOf()), 'canonical'), '1 0 0 0');
  const broken = summaryOf({}, { audits: { canonical: { score: null, scoreDisplayMode: 'error', errorMessage: 'boom' } } });
  assert.equal(counts(compareSeo(before, broken), 'canonical'), '0 0 0 1');
});

test('names the right line when one of two equal robots.txt lines is fixed', () => {
  const robots = (...lines) => summaryOf({ 'robots-txt': lines.map((index) => ({ index: String(index), line: 'foo', message: 'Bad' })) });
  const [rule] = compareSeo(robots(2, 20), robots(19)).rules;
  assert.deepEqual([rule.fixed.map((e) => e.position), rule.remaining.map((e) => e.position)], [['2'], ['19']]);
});

const image = (path, src) => ({ node: { ...node(path, `<img src="${src}">`, 'main > img'), nodeLabel: 'main > img' } });
const dead = (path, label) => ({ node: { ...node(path, '<a class="card">', 'nav > a.card'), nodeLabel: label } });

test('a new failure is not taken for an old one that shares its selector or its place', () => {
  const images = (...items) => summaryOf({ 'image-alt': items });
  assert.equal(counts(compareSeo(images(image('2', '/a.svg')), images(image('3', '/hero.svg'))), 'image-alt'), '1 0 1 0');
  assert.equal(counts(compareSeo(images(image('2', '/a.svg')), images(image('2', '/hero.svg'))), 'image-alt'), '1 0 1 0');
  // The same image, moved and given a class.
  const moved = image('7', '/a.svg');
  moved.node = { ...moved.node, selector: 'main > img.big', nodeLabel: 'main > img.big', snippet: '<img class="big" src="/a.svg">' };
  assert.equal(counts(compareSeo(images(image('2', '/a.svg')), images(moved)), 'image-alt'), '0 1 0 0');
});

test('links without a target are told apart by their text', () => {
  const before = summaryOf({ 'crawlable-anchors': [dead('0', 'Home'), dead('1', 'Shop')] });
  assert.match(formatSeoSummary(before), /- "Home"\n[^]*- "Shop"\n/);
  const [rule] = compareSeo(before, summaryOf({ 'crawlable-anchors': [dead('0', 'Shop')] })).rules;
  assert.deepEqual([rule.fixed, rule.remaining].map((list) => list.map((e) => e.text)), [['"Home"'], ['"Shop"']]);
});

test('a link is located by its language too, as Lighthouse judges the text by language', () => {
  const anchors = [{ ...anchor('/p', 'here', '1'), textLang: 'fr' }, { ...anchor('/p', 'here', '2'), textLang: 'en' }];
  assert.equal(only(summaryOf({ 'link-text': [{ ...link('/p', 'here'), textLang: 'en' }] }, { anchors }))[0].path, '2');
});

test('survives data that Lighthouse failed to collect', () => {
  const failed = new Error('PROTOCOL_TIMEOUT');
  const audits = { 'meta-description': { score: null, scoreDisplayMode: 'error', errorMessage: 'PROTOCOL_TIMEOUT' } };
  const summary = summaryOf({ 'link-text': [link('/a', 'Here')] }, { audits, metas: failed, links: failed, anchors: failed, robotsTxt: failed });
  assert.match(summary.warnings.join(), /meta-description check failed to run/);
});

test('says when a page is still blocked after the check passes, in the comparison as well', () => {
  const meta = (name, content, path) => ({ name, content, node: { devtoolsNodePath: path } });
  const google = meta('googlebot', 'noindex', '2');
  const before = summaryOf({ 'is-crawlable': [{ source: node('1', '<meta name="robots" content="noindex" />') }] }, { metas: [meta('robots', 'noindex', '1'), google] });
  assert.match(before.warnings.join('\n'), /<meta name="googlebot" content="noindex">/);
  assert.doesNotMatch(before.warnings.join('\n'), /<meta name="robots"/);
  const result = compareSeo(before, summaryOf({}, { metas: [meta('robots', 'index', '1'), google] }));
  assert.match(result.warnings.join('\n'), /<meta name="googlebot" content="noindex">/);
  assert.match(summaryOf({}, { metas: [meta('robots', 'index, follow', '1'), meta('robots', 'NoIndex', '2')] }).warnings.join(), /content="NoIndex"/);
  assert.doesNotMatch(summaryOf({}, { metas: [meta('robots', 'index, max-image-preview:none', '1')] }).warnings.join(), /max-image/);
});

test('compares the canonical link with the page the way a search engine would', () => {
  const warned = (url, href, extra = []) => summaryOf({}, { url, links: [...extra, { rel: 'canonical', source: 'head', href, hrefRaw: href }] }).warnings.join();
  assert.match(warned('https://shop.example/plants', 'http://localhost:3000/plants'), /local address/);
  assert.match(warned('https://shop.example/product?id=2', 'https://shop.example/product?id=1'), /canonical link points to/);
  assert.equal(warned('https://shop.example/product?id=2&utm_source=x', 'https://shop.example/product?id=2'), '');
  assert.equal(warned('https://shop.example/plants?sort=price', 'https://shop.example/plants'), '');
  assert.equal(warned('https://shop.example/index.html', 'https://shop.example/'), '');
  const empty = { rel: 'canonical', source: 'head', href: 'https://shop.example/plants', hrefRaw: '' };
  assert.match(warned('https://shop.example/plants', 'https://shop.example/', [empty]), /canonical link points to/);
  assert.match(warned('https://shop.example/#/plants', 'https://shop.example/'), /after the #/);
});

test('a robots.txt that fails to load is one finding', () => {
  const audits = { 'robots-txt': { score: 0, displayValue: 'Request for robots.txt returned HTTP status: 503', details: undefined } };
  assert.deepEqual(only(summaryOf({}, { audits })).map((e) => e.text), ['Request for robots.txt returned HTTP status: 503']);
  assert.match(only(summaryOf({}, { audits, robotsTxt: { status: 503, content: '<html>' } }))[0].text, /503/);
});
