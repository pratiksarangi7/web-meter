const MAX_ROWS = 3;
const MAX_HOPS = 6;

const ms = (n) => `${Math.round(n).toLocaleString('en-US')} ms`;
const kib = (n) => `${Math.round(n / 1024).toLocaleString('en-US')} KiB`;

/** Turn whatever Lighthouse uses to point at something into text. */
function describe(value, origin) {
  if (!value) return '';
  if (typeof value === 'string') return value.replace(`${origin}/`, '/').slice(0, 160);
  if (value.type === 'node') return (value.snippet || value.selector || '').replace(/\s+/g, ' ').slice(0, 160);
  if (value.type === 'source-location') {
    // Lighthouse counts lines from 0.
    const { file, line } = value.original ?? { file: value.url, line: value.line };
    return `${describe(file, origin)}:${line + 1}`;
  }
  return describe(String(value.value ?? value.text ?? ''), origin);
}

function describeRow(row, origin) {
  const subject = [row.url, row.source, row.origin, row.statistic, row.node]
    .map((value) => describe(value, origin)).filter(Boolean).join(' ');
  const facts = [];
  if (row.wastedBytes) facts.push(`estimated saving ${kib(row.wastedBytes)}`);
  else if (row.totalBytes) facts.push(kib(row.totalBytes));
  if (row.wastedMs) facts.push(`estimated saving ${ms(row.wastedMs)}`);
  if (Number.isFinite(row.cacheLifetimeMs)) facts.push(`cached for ${Math.round(row.cacheLifetimeMs / 1000)} s`);
  if (row.reflowTime) facts.push(`${ms(row.reflowTime)} of forced layout`);
  if (row.protocol) facts.push(describe(row.protocol, origin));
  if (row.value?.type === 'numeric') facts.push(String(row.value.value));
  return subject && (facts.length ? `${subject} (${facts.join(', ')})` : subject);
}

/** The slowest chain of requests where each one was only discovered through the one before it. */
function describeChain(tree, origin) {
  const hops = [];
  let level = tree.chains;
  for (;;) {
    const next = Object.values(level ?? {}).find((request) => request.isLongest);
    if (!next) break;
    hops.push(`${describe(next.url, origin)} (done at ${ms(next.navStartToEndTime)})`);
    level = next.children;
  }
  if (hops.length < 2) return [];
  const skipped = hops.length - MAX_HOPS;
  if (skipped > 0) hops.splice(MAX_HOPS / 2, skipped, `… ${skipped} more …`);
  return [`Longest chain: ${hops.join(' → ')}`];
}

function evidence(details, origin) {
  switch (details?.type) {
    case 'list': return details.items.flatMap((item) => evidence(item, origin));
    case 'list-section': return evidence(details.value, origin);
    case 'network-tree': return describeChain(details, origin);
    case 'checklist': return Object.values(details.items).filter((check) => !check.value).map((check) => `Failed check: ${check.label}`);
    case 'table':
    case 'opportunity': {
      const rows = details.items.map((row) => describeRow(row, origin)).filter(Boolean);
      const more = rows.length - MAX_ROWS;
      return more > 0 ? [...rows.slice(0, MAX_ROWS), `and ${more} more`] : rows;
    }
    default: return [];
  }
}

/** Every insight and diagnostic that didn't pass, with the files or elements it points at. */
export function findFailingInsights(lhr, metricAudits) {
  const skip = new Set([
    ...metricAudits,
    ...lhr.categories.performance.auditRefs.filter((ref) => ref.group === 'hidden').map((ref) => ref.id),
  ]);
  const { origin } = new URL(lhr.finalDisplayedUrl);
  return Object.values(lhr.audits)
    .filter((audit) => Number.isFinite(audit.score) && audit.score < 0.9 && !skip.has(audit.id))
    .map((audit) => ({
      id: audit.id,
      title: audit.title,
      detail: audit.displayValue ?? '',
      affects: Object.keys(audit.metricSavings ?? {}),
      evidence: evidence(audit.details, origin),
    }));
}

/**
 * Render-blocking files with Lighthouse's estimate, plus the biggest script that arrived after the
 * file but before first paint. If the page needs that script to render, the estimate is far too high.
 */
export function findRenderBlocking(lhr) {
  const requests = lhr.audits['network-requests']?.details?.items ?? [];
  const blocking = lhr.audits['render-blocking-insight']?.details?.items ?? [];
  const urls = new Set(blocking.map((item) => item.url));
  // The observed time shares a clock with the requests even when the reported FCP is simulated.
  const firstPaint = lhr.audits.metrics?.details?.items?.[0]?.observedFirstContentfulPaint;
  return blocking.map((item) => {
    const arrived = requests.find((request) => request.url === item.url)?.networkEndTime;
    const script = requests
      .filter((r) => r.resourceType === 'Script' && !urls.has(r.url) && r.networkEndTime > arrived && r.networkEndTime <= firstPaint)
      .sort((a, b) => b.resourceSize - a.resourceSize)[0];
    return {
      url: item.url,
      bytes: item.totalBytes,
      estimatedMs: Math.round(item.wastedMs ?? 0),
      laterScript: script ? {
        url: script.url,
        arrivedMs: Math.round(script.networkEndTime),
        blockerArrivedMs: Math.round(arrived),
        firstPaintMs: Math.round(firstPaint),
      } : null,
    };
  });
}
