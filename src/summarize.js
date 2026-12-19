import { findHotspots } from './hotspots.js';
import { findFailingInsights, findRenderBlocking } from './insights.js';
import { cleanSourcePath, createResolver, packageOf } from './sources.js';
import { median } from './stats.js';

export const METRICS = [
  { key: 'fcp', audit: 'first-contentful-paint', label: 'FCP', unit: 'ms' },
  { key: 'lcp', audit: 'largest-contentful-paint', label: 'LCP', unit: 'ms' },
  { key: 'tbt', audit: 'total-blocking-time', label: 'TBT', unit: 'ms' },
  { key: 'cls', audit: 'cumulative-layout-shift', label: 'CLS', unit: '' },
  { key: 'si', audit: 'speed-index', label: 'SI', unit: 'ms' },
];

const round = (value, digits = 0) => Number(value.toFixed(digits));
const items = (lhr, id) => lhr.audits[id]?.details?.items ?? [];
const element = (node) => node && { selector: node.selector, snippet: node.snippet };

function rate(score) {
  if (score >= 0.9) return 'good';
  return score >= 0.5 ? 'needs work' : 'poor';
}

function summarizeMetrics(lhrs) {
  const weights = Object.fromEntries(
    lhrs[0].categories.performance.auditRefs.map((ref) => [ref.id, ref.weight]),
  );
  return Object.fromEntries(METRICS.map(({ key, audit }) => {
    const digits = key === 'cls' ? 3 : 0;
    const values = lhrs.map((lhr) => lhr.audits[audit].numericValue)
      .filter(Number.isFinite)
      .map((value) => round(value, digits));
    if (!values.length) return [key, null];
    const score = median(lhrs.map((lhr) => lhr.audits[audit].score ?? 0));
    return [key, {
      median: round(median(values), digits),
      min: Math.min(...values),
      max: Math.max(...values),
      values,
      rating: rate(score),
      pointsLost: round((weights[audit] ?? 0) * (1 - score), 1),
    }];
  }));
}

/** The run closest to the medians, so the evidence matches the reported numbers. */
export function pickRepresentative(lhrs, metrics) {
  const distance = (lhr) => METRICS.reduce((sum, { key, audit }) => {
    const metric = metrics[key];
    const value = lhr.audits[audit].numericValue;
    if (!metric || !Number.isFinite(value)) return sum;
    return sum + Math.abs(value - metric.median) / (metric.median || 1);
  }, 0);
  return lhrs.reduce((best, lhr) => (distance(lhr) < distance(best) ? lhr : best));
}

function lcpNode(lhr) {
  return items(lhr, 'lcp-breakdown-insight').find((item) => item.type === 'node');
}

function summarizeLcp(lhr, lhrs) {
  const phases = items(lhr, 'lcp-breakdown-insight').find((item) => item.type === 'table')?.items ?? [];
  const node = lcpNode(lhr);
  const checklist = items(lhr, 'lcp-discovery-insight').find((item) => item.type === 'checklist');
  return {
    element: element(node) ?? null,
    seenInRuns: node ? lhrs.filter((other) => lcpNode(other)?.selector === node.selector).length : 0,
    phases: phases.map(({ label, duration }) => ({ label, ms: round(duration) })),
    failedChecks: Object.values(checklist?.items ?? {})
      .filter((check) => check.value === false)
      .map((check) => check.label),
  };
}

function summarizeShifts(lhr, lhrs) {
  const shifts = new Map();
  for (const item of items(lhr, 'layout-shifts')) {
    const selector = item.node?.selector ?? '(unknown element)';
    const shift = shifts.get(selector) ?? { element: element(item.node) ?? { selector }, score: 0, count: 0, suspects: new Map() };
    shift.score += item.score;
    shift.count += 1;
    for (const { cause, extra } of item.subItems?.items ?? []) {
      const suspect = { cause, selector: extra?.selector, snippet: extra?.snippet, url: extra?.value };
      shift.suspects.set(JSON.stringify(suspect), suspect);
    }
    shifts.set(selector, shift);
  }
  return [...shifts.values()].sort((a, b) => b.score - a.score).slice(0, 5).map((shift) => ({
    ...shift,
    score: round(shift.score, 3),
    suspects: [...shift.suspects.values()],
    seenInRuns: lhrs.filter((other) =>
      items(other, 'layout-shifts').some((item) => item.node?.selector === shift.element.selector)).length,
  }));
}

/** Minified bytes shipped per npm package, from Lighthouse's treemap. */
function summarizeScripts(lhr) {
  const groups = new Map();
  const visit = (node, path, url) => {
    if (node.children?.length) {
      for (const child of node.children) visit(child, `${path}/${child.name}`, url);
      return;
    }
    const file = cleanSourcePath(path.replace(/^\//, ''));
    const name = path ? packageOf(file) ?? '(app code)' : url;
    const group = groups.get(name) ?? { name, bytes: 0, unusedBytes: 0 };
    group.bytes += node.resourceBytes ?? 0;
    group.unusedBytes += node.unusedBytes ?? 0;
    groups.set(name, group);
  };
  for (const script of lhr.audits['script-treemap-data']?.details?.nodes ?? []) visit(script, '', script.name);
  return [...groups.values()].sort((a, b) => b.bytes - a.bytes).slice(0, 10);
}

function summarizeTransfer(lhr) {
  return Object.fromEntries(
    items(lhr, 'resource-summary')
      .filter((item) => item.requestCount > 0)
      .map((item) => [item.resourceType, item.transferSize]),
  );
}

/** Identifies the build that was served, so a stale one can be caught later. */
function fingerprint(lhr) {
  return items(lhr, 'network-requests')
    .filter((r) => r.statusCode === 200 && ['Document', 'Script', 'Stylesheet', 'Image', 'Font'].includes(r.resourceType))
    .map((r) => `${r.url.replace(/^https?:\/\/[^/]+/, '')} ${r.resourceSize}`)
    .sort();
}

const DEV_URL = /\/@vite\/client|\/@react-refresh|\/_next\/static\/development\/|hmr-client|webpack-dev-server|react-refresh/;
const DEV_SOURCE = /react-dom[^/]*\.development\.js/;

function findWarnings(lhr, lhrs, profiled, hotspots) {
  const warnings = [];
  const requests = items(lhr, 'network-requests');
  const sources = (profiled?.sourceMaps ?? []).flatMap(({ map }) => map?.sources ?? []);
  if (requests.some((r) => DEV_URL.test(r.url)) || sources.some((source) => DEV_SOURCE.test(source))) {
    warnings.push('This is a development build. Its timings and bundle sizes say little about production. Measure a production build instead.');
  }
  const path = (url) => new URL(url).pathname.replace(/\/$/, '');
  if (path(lhr.requestedUrl) !== path(lhr.finalDisplayedUrl)) {
    warnings.push(`The page redirected to ${lhr.finalDisplayedUrl}, so that is what was measured (a login page, perhaps?).`);
  }
  const text = requests.filter((r) => ['Script', 'Stylesheet'].includes(r.resourceType) && r.resourceSize > 10_000);
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(lhr.finalDisplayedUrl).hostname)
    && text.length && text.every((r) => r.transferSize >= r.resourceSize)) {
    warnings.push('The local server sends JS and CSS uncompressed. A production host probably compresses them, so load times here are pessimistic.');
  }
  if (hotspots?.scriptMs >= 100 && hotspots.mappedShare < 0.5) {
    warnings.push('No usable source maps, so CPU hotspots point at minified code. Turn on source maps in the build to get file names.');
  }
  if (lhrs.length < 4) {
    warnings.push(`Only ${lhrs.length} run(s). At least 4 before and 4 after are needed to confirm a change.`);
  }
  for (const warning of lhr.runWarnings ?? []) warnings.push(`Lighthouse: ${warning}`);
  return warnings;
}

/**
 * Condense several Lighthouse results into what is needed to diagnose the page.
 *
 * @param {object[]} lhrs Lighthouse results for the same page
 * @param {{traceEvents: object[], sourceMaps: object[]} | null} profiled
 */
export function summarize(lhrs, profiled) {
  const metrics = summarizeMetrics(lhrs);
  const lhr = pickRepresentative(lhrs, metrics);
  const scores = lhrs.map((run) => Math.round((run.categories.performance.score ?? 0) * 100));
  const hotspots = profiled && findHotspots(profiled.traceEvents, createResolver(profiled.sourceMaps));
  const longTasks = items(lhr, 'long-tasks').filter((task) => task.duration > 50);

  const summary = {
    version: 1,
    url: lhr.requestedUrl,
    finalUrl: lhr.finalDisplayedUrl,
    measuredAt: lhr.fetchTime,
    settings: {
      runs: lhrs.length,
      formFactor: lhr.configSettings.formFactor,
      throttling: lhr.configSettings.throttlingMethod,
      lighthouse: lhr.lighthouseVersion,
    },
    benchmarkIndex: round(median(lhrs.map((run) => run.environment.benchmarkIndex))),
    warnings: findWarnings(lhr, lhrs, profiled, hotspots),
    score: { median: median(scores), min: Math.min(...scores), max: Math.max(...scores), values: scores },
    metrics,
    lcp: summarizeLcp(lhr, lhrs),
    shifts: summarizeShifts(lhr, lhrs),
    mainThread: {
      longTaskCount: longTasks.length,
      longTaskMs: round(longTasks.reduce((sum, task) => sum + task.duration, 0)),
      longestMs: round(Math.max(0, ...longTasks.map((task) => task.duration))),
      longTaskMsBeforeFcp: round(longTasks
        .filter((task) => task.startTime < (metrics.fcp?.median ?? 0))
        .reduce((sum, task) => sum + task.duration, 0)),
      hotspots,
    },
    images: items(lhr, 'image-delivery-insight').slice(0, 5).map((item) => ({
      url: item.url,
      element: element(item.node),
      bytes: item.totalBytes,
      wastedBytes: item.wastedBytes,
      reasons: (item.subItems?.items ?? []).map((sub) => sub.reason),
    })),
    unsizedImages: items(lhr, 'unsized-images').slice(0, 5).map((item) => ({ url: item.url, element: element(item.node) })),
    renderBlocking: findRenderBlocking(lhr),
    serverResponseMs: round(lhr.audits['server-response-time']?.numericValue ?? 0),
    scripts: summarizeScripts(lhr),
    thirdParties: items(lhr, 'third-parties-insight')
      .map((item) => ({
        name: typeof item.entity === 'string' ? item.entity : item.entity?.text,
        bytes: item.transferSize,
        mainThreadMs: round(item.mainThreadTime ?? 0),
      }))
      .filter((party) => party.name)
      .slice(0, 5),
    transfer: summarizeTransfer(lhr),
    insights: findFailingInsights(lhr, METRICS.map((metric) => metric.audit)),
    fingerprint: fingerprint(lhr),
  };
  return { summary, representative: lhr };
}
