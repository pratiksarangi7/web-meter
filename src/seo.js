import { compareRules } from './a11y-compare.js';
import { pointsOf, summarizeCategory } from './category.js';
import { devToolsWarning, isLocal, redirectWarning } from './warnings.js';

const CATEGORY = 'seo';

const findingKey = (e) => JSON.stringify([e.text, e.url, e.position, e.path, e.snippet]);

const looks = (e) => [e.text, e.url, e.snippet];
// How to recognise a finding after an edit, most certain first. A check of the whole page has at
// most one finding, so a different message there means the same problem, not a new one.
const IDENTITIES = [
  (e) => [e.text, e.url, e.position, e.path, e.snippet],
  looks,
  (e) => (e.url && e.path ? [e.selector, e.url] : looks(e)),
  // Siblings share a selector, and an inserted element takes over a path, so these need the name as well.
  (e) => (e.path ? [e.path, e.name] : looks(e)),
  (e) => (e.name ? ['name', e.name] : [e.path, ...looks(e)]),
  (e) => (e.wholePage ? ['page'] : [e.path, ...looks(e)]),
];

/** How many lines apart two findings in robots.txt are, to tell apart lines that say the same. */
const distance = (a, b) => Math.abs(Number(a.position ?? 0) - Number(b.position ?? 0));

/** Lighthouse puts an Error in place of data it failed to collect. */
const listOf = (artifact) => (Array.isArray(artifact) ? artifact : []);
const element = (node) => (node ? { path: node.path ?? node.devtoolsNodePath, selector: node.selector, snippet: node.snippet } : {});
const itemsOf = (audit) => audit.details?.items ?? [];

/** Client-rendered apps are often served with a fallback that answers every unknown path with index.html. */
const isHtml = (robotsTxt) => /^\s*<(?:!doctype|!--|html|head)/i.test(robotsTxt?.content ?? '');

/** A robots meta tag, a response header or a line of robots.txt. */
function readBlocker({ source }, { robotsTxt }) {
  if (typeof source === 'string') return { text: `Response header ${source}` };
  if (source.type !== 'source-location') return { text: 'Robots meta tag', ...element(source) };
  const line = robotsTxt?.content?.split(/\r\n|\r|\n/)[source.line]?.trim();
  return { text: line || 'Blocked by a rule', url: '/robots.txt', position: String(source.line + 1) };
}

/** Lighthouse gives a link's text and target but not where it is, so look it up among the page's links. */
function readLinks(audit, { anchors }) {
  const unused = listOf(anchors).filter((anchor) => !anchor.rel?.includes('nofollow'));
  return itemsOf(audit).map(({ href, text, textLang }) => {
    const index = unused.findIndex((anchor) => anchor.href === href && anchor.text.trim() === text && anchor.textLang === textLang);
    const [anchor] = index < 0 ? [] : unused.splice(index, 1);
    return { text: `"${text}"`, url: href, ...element(anchor?.node) };
  });
}

function readRobotsTxt(audit, { robotsTxt }) {
  // Otherwise every line of the page would be listed as a syntax error.
  if (itemsOf(audit).length && isHtml(robotsTxt)) {
    return [{ text: 'The server answers with an HTML page, which usually means the file does not exist', url: '/robots.txt', wholePage: true }];
  }
  return itemsOf(audit).map(({ index, line, message }) => ({ text: `${message}: ${line.trim()}`, url: '/robots.txt', position: String(index) }));
}

/** What to list for each check. Checks not listed here point at elements, or fail for the page as a whole. */
const READ = {
  'is-crawlable': (audit, result) => itemsOf(audit).map((item) => readBlocker(item, result)),
  'document-title': () => [{ text: 'The page has no title, or an empty one', wholePage: true }],
  'link-text': readLinks,
  'robots-txt': readRobotsTxt,
  hreflang: (audit) => itemsOf(audit).map(({ source, subItems }) => ({
    text: (subItems?.items ?? []).map(({ reason }) => reason).join(', '),
    ...(typeof source === 'string' ? { snippet: source, selector: 'response header' } : element(source)),
  })),
};
/** Elements that look alike are told apart by their text, or by the file an image shows. */
const readElements = (audit) => itemsOf(audit).filter(({ node }) => node).map(({ node }) => {
  // Lighthouse falls back to the selector when an element has no text.
  const label = node.nodeLabel === node.selector ? '' : node.nodeLabel;
  return { text: label ? `"${label}"` : '', name: label || node.snippet?.match(/\ssrc="([^"]*)"/)?.[1], ...element(node) };
});

function findingsOf(audit, result) {
  const { origin } = new URL(result.lhr.finalDisplayedUrl);
  const found = (READ[audit.id] ?? readElements)(audit, result);
  if (!found.length) found.push({ text: audit.explanation ?? audit.displayValue ?? '', wholePage: true });
  // Written relative to the page, so results from another port or host still match.
  const all = found.map((finding) => ({ ...finding, url: finding.url?.replace(`${origin}/`, '/') }));
  return [...new Map(all.map((finding) => [findingKey(finding), finding])).values()];
}

function failingRules(result) {
  const { lhr } = result;
  const points = pointsOf(lhr, CATEGORY);
  return lhr.categories[CATEGORY].auditRefs.filter(({ id }) => lhr.audits[id].score === 0).map(({ id, weight }) => ({
    id, title: lhr.audits[id].title, scored: weight > 0, pointsLost: points(weight), elements: findingsOf(lhr.audits[id], result),
  }));
}

const pagePath = (url) => new URL(url).pathname.replace(/\/(?:index\.html)?$/, '') || '/';

/**
 * Lighthouse notices a canonical link to the home page only if it has the same origin, which it doesn't
 * when a local build names the live site. One link in index.html, shared by every route, causes this.
 */
function canonicalWarning({ lhr, links }) {
  if (lhr.audits.canonical?.score !== 1) return null;
  const canonical = listOf(links).find(({ rel, source, href, hrefRaw }) => rel === 'canonical' && source !== 'body' && href && hrefRaw !== '')?.href;
  if (!canonical) return null;
  const page = lhr.finalDisplayedUrl;
  if (isLocal(canonical) && !isLocal(page)) {
    return `The canonical link points to ${canonical}, a local address that search engines can't open. The check passes anyway.`;
  }
  // Leaving parameters out is what canonical links are for. A different value names another page.
  const asked = new URL(page).searchParams;
  const sameQuery = [...new URL(canonical).searchParams].every(([name, value]) => asked.getAll(name).includes(value));
  if (pagePath(canonical) === pagePath(page) && sameQuery) return null;
  return `The canonical link points to ${canonical}, but this page is ${pagePath(page)}${new URL(page).search}. Unless this page is a duplicate of that one, search engines may leave it out. The check passes anyway.`;
}

/**
 * Lighthouse reads only the first robots tag, and passes if any one crawler is allowed. Search engines
 * obey the strictest of the tags that apply to them.
 */
function indexingWarnings({ lhr, metas }) {
  const audit = lhr.audits['is-crawlable'];
  const listedPaths = itemsOf(audit).map(({ source }) => source?.path);
  const blocking = listOf(metas).filter(({ name, content, node }) => /^(?:robots|googlebot|bingbot)$/i.test(name ?? '')
    && (content ?? '').split(',').some((part) => /^(?:noindex|none)$/i.test(part.trim()))
    && !listedPaths.includes(node?.devtoolsNodePath));
  return [
    ...(audit.warnings ?? []).map((text) => `is-crawlable: ${text}`),
    ...blocking.map(({ name, content }) => `<meta name="${name}" content="${content}"> also blocks indexing, but Lighthouse does not count it.`),
  ];
}

const allIndexingWarnings = (results) => [...new Set(results.flatMap(indexingWarnings))];

function findWarnings(results, rules, failedToRun) {
  const warnings = [];
  for (const result of results) {
    const { lhr, metas } = result;
    warnings.push(redirectWarning(lhr), canonicalWarning(result));
    if (new URL(lhr.finalDisplayedUrl).hash.startsWith('#/')) {
      warnings.push('Search engines ignore what comes after the #, so to them every route of this app is one page. Use real paths for pages people should find.');
    }
    if (listOf(metas).filter(({ name }) => name === 'description').length > 1) {
      warnings.push('The page has more than one meta description. Lighthouse reads only the first, so check that it is the right one.');
    }
    // A check can pass with a warning.
    for (const { id } of lhr.categories[CATEGORY].auditRefs.filter((ref) => ref.id !== 'is-crawlable')) warnings.push(...(lhr.audits[id].warnings ?? []).map((text) => `${id}: ${text}`));
    warnings.push(...(lhr.runWarnings ?? []).map((text) => `Lighthouse: ${text}`));
  }
  warnings.push(...allIndexingWarnings(results), ...failedToRun, devToolsWarning(rules.flatMap((rule) => rule.elements)));
  if (isLocal(results[0].lhr.finalDisplayedUrl)) {
    warnings.push('This is a local server. robots.txt, status codes and X-Robots-Tag headers are what it sends, not necessarily what your host sends. Measure the deployed URL to check those.');
  }
  return warnings.filter(Boolean);
}

/** @param {Array<{device: string, lhr: object, robotsTxt?: object, anchors?: object[], links?: object[], metas?: object[]}>} results */
export const summarizeSeo = (results) => ({
  ...summarizeCategory(results, CATEGORY, { failingRules, findWarnings, keyOf: findingKey }),
  indexing: allIndexingWarnings(results),
  manualChecks: Object.values(results[0].lhr.audits).filter((audit) => audit.scoreDisplayMode === 'manual').map((audit) => audit.title),
});

export function compareSeo(before, after) {
  const result = compareRules(before, after, { identities: IDENTITIES, keyOf: findingKey, distance });
  // Otherwise "fixed" could be read as "can be indexed now".
  return { ...result, warnings: [...result.warnings, ...after.indexing.map((text) => `Still true afterwards: ${text}`)] };
}
