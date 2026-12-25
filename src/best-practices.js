import { compareRules } from './a11y-compare.js';
import { mergeDevices, round } from './a11y.js';
import { cleanSourcePath, createResolver } from './sources.js';
import { DEV_URL, isLocal, redirectWarning } from './warnings.js';

const CATEGORY = 'best-practices';
/** Checks of the headers sent with the page. They come from whatever server is being measured. */
const HEADER_CHECKS = new Set(['csp-xss', 'has-hsts', 'origin-isolation', 'clickjacking-mitigation', 'trusted-types-xss']);

/**
 * Drop what differs between two loads of the same build: timestamps, and positions in stack traces.
 * A number in a path or file name stays, because there it usually names a different thing.
 */
const steady = (text) => (text ?? '')
  .replace(/(?<![\w/.-])1[5-9]\d{8}(?:\d{3})?\b/g, '#')
  .replace(/^\s+at .*$/gm, (frame) => (/:\d+:\d+\)?$/.test(frame) ? frame.slice(0, frame.lastIndexOf(' ')) : frame));

// A hash after the name, as in index-DVXIsx2J.js and main.3f9a01bc.chunk.js, or as the whole name.
const ASSET_HASH = /(?:[-.]([\w-]{8}|[A-Za-z0-9]{8,64})|[/_]([0-9a-f]{8,64}))(?=(?:\.chunk|\.min|\._)?\.(?:m?js|css|map|json|png|jpe?g|gif|webp|avif|svg|woff2?|ttf)\b)/g;
/** Tells hashes from words ("red-shoe", "menuOpen"), dates ("20260101") and sizes ("1920x1080"). */
const looksHashed = (part) => /[a-z]/i.test(part) && (/\d/.test(part) || /[a-z][A-Z]|[A-Z]{2}/.test(part))
  && !/^(?:[a-z]+[A-Z][a-z]+|\d+x\d+p?)$/.test(part);

/** Drop what also differs between two builds: hashes in file names, and stack traces. */
const loose = (text) => steady(text)
  .replace(/\n\s+at .*/g, '')
  .replace(ASSET_HASH, (match, suffix, name) => (looksHashed(suffix ?? name) ? '' : match));

// Tells findings in one result apart. Keep it strict: whatever this merges is never reported.
const findingKey = (e) => JSON.stringify([e.file, e.line, e.position, steady(e.text), steady(e.url), e.path, e.snippet]);

const looseIdentity = (e) => [e.file, loose(e.text), loose(e.url), e.snippet];
// How to recognise a finding after an edit, most certain first. Editing a file moves the lines below.
// Resizing an image changes its text and snippet, and replacing it changes its URL.
const IDENTITIES = [
  (e) => [e.file, e.line, e.position, e.text, e.url, e.path, e.snippet],
  (e) => [e.file, steady(e.text), steady(e.url), e.snippet],
  looseIdentity,
  (e) => (e.path ? [e.path, loose(e.url)] : looseIdentity(e)),
  (e) => (e.path ? [e.selector, loose(e.url)] : looseIdentity(e)),
  (e) => (e.path ? [e.path] : looseIdentity(e)),
];

/** How far apart two places in one file are, to tell apart findings that differ only in their place. */
function distance(a, b) {
  const [[line, column], [otherLine, otherColumn]] = [a, b].map((e) => (e.position?.split(':').map(Number) ?? [e.line ?? 0, 0]));
  return Math.abs(line - otherLine) * 1e6 + Math.abs(column - otherColumn);
}

/** Where a script position is in the source, or in the served file if there is no source map. */
function locate(source, resolve) {
  if (!source) return {};
  const line = Math.max(source.line, 0);
  const column = Math.max(source.column, 0);
  const original = resolve(source.url, line, column)
    ?? (source.original && { file: cleanSourcePath(source.original.file), line: source.original.line + 1 });
  if (original) return { file: original.file, line: original.line };
  // Lighthouse also uses 0:0 for "this whole file", such as a request that failed.
  return { url: source.url, ...(line || column ? { position: `${line + 1}:${column + 1}` } : {}) };
}

const plain = (value) => (typeof value === 'object' && value !== null ? value.value ?? value.text : value);
const sentence = (...parts) => parts.map(plain).filter(Boolean).join(', ');

/** What each check says about one failure. Checks not listed here only give a location. */
const DESCRIBE = {
  'is-on-https': (item) => ({ text: item.resolution, url: item.url }),
  'errors-in-console': (item) => ({ text: item.description }),
  deprecations: (item) => ({ text: item.value }),
  'third-party-cookies': (item) => ({ text: `Cookie ${item.name}`, url: item.url }),
  'image-aspect-ratio': (item) => ({ text: `Shown at ${item.displayedAspectRatio}, but the file is ${item.actualAspectRatio}`, url: item.url }),
  'image-size-responsive': (item) => ({ text: `Shown at ${item.displayedSize}, file is ${item.actualSize}, needs ${item.expectedSize}`, url: item.url }),
  baseline: (item) => ({ text: sentence(item.featureId, item.displayStatus?.displayString) }),
};

/** One table row can hold several problems, such as every URL behind one kind of issue. */
function readItem(id, item) {
  const subItems = item.subItems?.items ?? [];
  if (id === 'inspector-issues') {
    return subItems.length ? subItems.map(({ url }) => ({ text: item.issueType, url })) : [{ text: item.issueType }];
  }
  if (id === 'valid-source-maps') return subItems.map(({ error }) => ({ text: error, url: item.scriptUrl }));
  if (HEADER_CHECKS.has(id)) {
    const rows = subItems.length ? subItems : [item];
    return rows.map((row) => ({ text: sentence(row.directive, row.description, row.severity ?? item.severity) }));
  }
  return [DESCRIBE[id]?.(item) ?? {}];
}

function findingsOf(audit, resolve, origin) {
  // Written relative to the page, so results from another port or host still match.
  const local = (text) => plain(text)?.replaceAll(`${origin}/`, '/');
  let items = audit.details?.items ?? [];
  // The rest of this list is what works in every current browser.
  if (audit.id === 'baseline') items = items.filter((item) => item.displayStatus?.status === 'limited');
  const found = items.flatMap((item) => readItem(audit.id, item).map((finding) => {
    const place = locate(item.source?.type === 'source-location' ? item.source : item.sourceLocation, resolve);
    const { node } = item;
    const all = { ...finding, ...place };
    return {
      ...all,
      text: local(all.text)?.replace(/[^\S\n]+/g, ' ') ?? '',
      // Without its origin, an insecure URL would no longer show why it fails.
      url: audit.id === 'is-on-https' ? all.url : local(all.url),
      ...(node ? { path: node.path, selector: node.selector, snippet: node.snippet } : {}),
    };
  }));
  // Checks of the whole page, such as the doctype, have nothing to list.
  if (!found.length && audit.score === 0) found.push({ text: audit.explanation ?? '' });

  // An error in a loop or an interval is one problem however often it was logged.
  const unique = new Map();
  for (const finding of found) {
    const seen = unique.get(findingKey(finding)) ?? { ...finding, count: 0 };
    seen.count += 1;
    unique.set(findingKey(finding), seen);
  }
  return [...unique.values()];
}

function failingRules({ lhr, sourceMaps }) {
  const { auditRefs } = lhr.categories[CATEGORY];
  const resolve = createResolver(sourceMaps);
  const { origin } = new URL(lhr.finalDisplayedUrl);
  const total = auditRefs.filter(({ id }) => Number.isFinite(lhr.audits[id].score))
    .reduce((sum, ref) => sum + ref.weight, 0) || 1;
  return auditRefs.flatMap(({ id, weight }) => {
    const audit = lhr.audits[id];
    // Informative checks never fail, whatever they find. The library list isn't a problem at all.
    const failed = audit.score === 0 || (audit.scoreDisplayMode === 'informative' && id !== 'js-libraries');
    const elements = failed ? findingsOf(audit, resolve, origin) : [];
    if (!elements.length) return [];
    return [{
      id, title: audit.title, scored: weight > 0, header: HEADER_CHECKS.has(id), pointsLost: round((weight / total) * 100), elements,
    }];
  });
}

function findWarnings(results, rules, errored) {
  const warnings = new Set();
  for (const { lhr, scripts } of results) {
    const redirect = redirectWarning(lhr);
    if (redirect) warnings.add(redirect);
    if (scripts?.some(({ url }) => DEV_URL.test(url ?? ''))) {
      warnings.add('This is a dev server. React logs extra warnings here, which are worth fixing, but some findings may come from its own tooling. Measure a production build for the score users would get.');
    }
    for (const warning of lhr.runWarnings ?? []) warnings.add(`Lighthouse: ${warning}`);
  }
  for (const { id, device, message } of errored) {
    warnings.add(`The ${id} check failed to run on ${device} (${message}), so its result is unknown.`);
  }
  if (isLocal(results[0].lhr.finalDisplayedUrl)) {
    warnings.add(`This is a local server, so whether the page itself is served over HTTPS was not tested${rules.some((rule) => rule.header) ? ' and the security headers are the ones it sends, not necessarily the ones your host sends' : ''}. Measure the deployed URL to check those.`);
  }
  return [...warnings];
}

/**
 * Condense one Lighthouse best-practices result per device into what fails and where. Findings are
 * kept in `elements`, as for accessibility, so both categories are compared by the same code.
 *
 * @param {Array<{device: string, lhr: object, sourceMaps?: object[], scripts?: object[]}>} results
 */
export function summarizeBestPractices(results) {
  const [{ lhr }] = results;
  const audits = (result, mode) => result.lhr.categories[CATEGORY].auditRefs
    .map(({ id }) => result.lhr.audits[id]).filter((audit) => audit.scoreDisplayMode === mode);
  const rules = mergeDevices(results, failingRules, findingKey);
  const errored = results.flatMap((result) => audits(result, 'error')
    .map(({ id, errorMessage }) => ({ id, device: result.device, message: errorMessage })));
  return {
    version: 1,
    category: CATEGORY,
    url: lhr.requestedUrl,
    finalUrl: lhr.finalDisplayedUrl,
    measuredAt: lhr.fetchTime,
    settings: { devices: results.map(({ device }) => device), lighthouse: lhr.lighthouseVersion },
    warnings: findWarnings(results, rules, errored),
    scores: Object.fromEntries(results.map((result) => {
      const { score } = result.lhr.categories[CATEGORY];
      return [result.device, score === null ? null : Math.round(score * 100)];
    })),
    rules,
    undecided: [],
    errored: errored.map(({ id, device }) => ({ id, device })),
    notApplicable: Object.fromEntries(results.map((result) => [
      result.device, audits(result, 'notApplicable').map((audit) => audit.id),
    ])),
  };
}

export const compareBestPractices = (before, after) => compareRules(before, after, { identities: IDENTITIES, keyOf: findingKey, distance });
