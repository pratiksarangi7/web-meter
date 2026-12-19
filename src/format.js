import { METRICS } from './summarize.js';

const kib = (bytes) => `${Math.round(bytes / 1024).toLocaleString('en-US')} KiB`;
const value = (key, n) => {
  if (key === 'score') return String(n);
  return key === 'cls' ? n.toFixed(3) : `${n.toLocaleString('en-US')} ms`;
};
const code = (text) => `\`${String(text).replace(/\s+/g, ' ').slice(0, 220)}\``;

// Which section reports each audit. When a section is left out, its audits go under "Also flagged".
const REPORTED_BY = {
  loading: ['lcp-breakdown-insight', 'lcp-discovery-insight', 'image-delivery-insight', 'render-blocking-insight', 'server-response-time'],
  mainThread: ['bootup-time', 'mainthread-work-breakdown', 'long-tasks'],
  shifts: ['layout-shifts', 'cls-culprits-insight', 'unsized-images'],
  scripts: ['unused-javascript'],
  thirdParties: ['third-parties-insight'],
};

const label = (key) => METRICS.find((metric) => metric.key === key)?.label ?? 'Score';

function comparabilityNote({ throttling }) {
  return throttling === 'simulate'
    ? 'Comparing with Chrome DevTools or PageSpeed Insights: both estimate the slowdown by default, as this run did. Scores still differ if the build (dev or production), device type, host or browser extensions differ. Arrival times and request chains below were observed without the slowdown.'
    : 'Comparing with Chrome DevTools or PageSpeed Insights: their scores will differ. This run really slowed the network and CPU, while both of them estimate the slowdown by default. For a comparable score, measure the same production build and device type with `--throttling simulate`.';
}

function metricsTable({ score, metrics }) {
  const rows = METRICS.filter(({ key }) => metrics[key]).map(({ key, label: name }) => {
    const m = metrics[key];
    return `| ${name} | ${value(key, m.median)} | ${value(key, m.min)} – ${value(key, m.max)} | ${m.rating} | ${m.pointsLost} |`;
  });
  return [
    `Score: **${score.median}** (${score.min}–${score.max})`,
    '',
    '| Metric | Median | Range | Rating | Points lost |',
    '| :- | -: | -: | :- | -: |',
    ...rows,
  ];
}

function renderBlockingDoubt({ laterScript }) {
  if (!laterScript) return [];
  const { url, arrivedMs, blockerArrivedMs, firstPaintMs } = laterScript;
  return [`  - That is probably far too high if the page renders in the browser. This file arrived at ${value('fcp', blockerArrivedMs)}, but ${url} arrived at ${value('fcp', arrivedMs)} and first paint came at ${value('fcp', firstPaintMs)}. If nothing shows until that script runs, unblocking this file saves little.`];
}

function lcpSection({ lcp, images, renderBlocking, serverResponseMs, settings }) {
  const lines = ['## Loading (FCP, LCP, SI)'];
  if (lcp.element) {
    lines.push(`- LCP element, same in ${lcp.seenInRuns}/${settings.runs} runs: ${code(lcp.element.selector)} ${code(lcp.element.snippet)}`);
  }
  if (lcp.phases.length) {
    const total = lcp.phases.reduce((sum, phase) => sum + phase.ms, 0) || 1;
    lines.push(`- LCP time went to: ${lcp.phases.map((p) => `${p.label.toLowerCase()} ${p.ms} ms (${Math.round((p.ms / total) * 100)}%)`).join(', ')}`);
    if (settings.throttling === 'simulate') {
      lines.push('  - These phases are unthrottled observations, while LCP itself is simulated. They understate download time.');
    }
  }
  for (const check of lcp.failedChecks) lines.push(`- LCP image check failed: ${check}`);
  for (const image of images) {
    lines.push(`- Oversized image ${image.url}: ${kib(image.bytes)}, estimated saving ${kib(image.wastedBytes)}. Used by ${code(image.element?.snippet ?? 'unknown')}`);
    for (const reason of image.reasons) lines.push(`  - ${reason}`);
  }
  for (const r of renderBlocking) {
    lines.push(`- Render-blocking: ${r.url} (${kib(r.bytes)}). Lighthouse estimates a saving of ${value('fcp', r.estimatedMs)}`);
    lines.push(...renderBlockingDoubt(r));
  }
  if (serverResponseMs > 600) lines.push(`- Slow server response: ${serverResponseMs} ms`);
  return lines;
}

function mainThreadSection({ mainThread, metrics }) {
  const { longTaskCount, longTaskMs, longestMs, longTaskMsBeforeFcp, hotspots } = mainThread;
  const lines = ['## Main thread', `- ${longTaskCount} long task(s), ${longTaskMs} ms in total, longest ${longestMs} ms`];
  if (longTaskMsBeforeFcp >= 200 && metrics.tbt?.rating === 'good') {
    lines.push(`- ${longTaskMsBeforeFcp} ms of that started before first paint. TBT only counts time after FCP, so here the work shows up as slow FCP and LCP instead.`);
  }
  if (!hotspots) return lines;
  if (hotspots.functions.length) {
    lines.push(`- Hot functions in the app (self = its own body, total = including calls; ${hotspots.scriptMs} ms of script sampled):`);
    for (const f of hotspots.functions) {
      const at = f.column ? `${f.file}:${f.line}:${f.column}` : `${f.file}:${f.line}`;
      lines.push(`  - ${f.name} at ${at}: self ${f.selfMs} ms, total ${f.totalMs} ms`);
    }
  }
  if (hotspots.packages.length) {
    lines.push(`- Time inside packages: ${hotspots.packages.map((p) => `${p.name} ${p.selfMs} ms`).join(', ')}`);
  }
  return lines;
}

function shiftSection({ shifts, unsizedImages, settings }) {
  const lines = ['## Layout shift'];
  for (const shift of shifts) {
    lines.push(`- ${code(shift.element.selector)} moved, score ${shift.score} over ${shift.count} shift(s), seen in ${shift.seenInRuns}/${settings.runs} runs`);
    for (const s of shift.suspects) {
      lines.push(`  - Lighthouse suspects: ${s.cause} ${s.snippet ? code(s.snippet) : s.url ?? ''}`.trimEnd());
    }
  }
  for (const image of unsizedImages) lines.push(`- Image without width and height: ${code(image.element?.snippet ?? image.url)}`);
  return lines;
}

function scriptSection({ scripts, transfer }) {
  return [
    '## JavaScript shipped',
    `${kib(transfer.script ?? 0)} over the network. Minified sizes by package:`,
    '',
    '| Package | Size | Unused during load |',
    '| :- | -: | -: |',
    ...scripts.map((s) => `| ${s.name} | ${kib(s.bytes)} | ${kib(s.unusedBytes)} |`),
  ];
}

function insightSection(insights, renderBlocking) {
  return [
    '## Also flagged',
    ...insights.flatMap((insight) => [
      `- ${insight.title}${insight.detail ? ` (${insight.detail})` : ''}${insight.affects.length ? `, affects ${insight.affects.join(' and ')}` : ''} [${insight.id}]`,
      ...insight.evidence.map((line) => `  - ${line}`),
      ...(insight.id === 'render-blocking-insight' ? renderBlocking.slice(0, 1).flatMap(renderBlockingDoubt) : []),
    ]),
  ];
}

export function formatSummary(summary) {
  const { metrics, settings } = summary;
  const struggling = (...keys) => keys.some((key) => metrics[key] && metrics[key].rating !== 'good');
  const sections = [
    [
      `# ${summary.url}`,
      `${settings.runs} run(s), ${settings.formFactor}, ${settings.throttling} throttling, Lighthouse ${settings.lighthouse}`,
      '',
      comparabilityNote(settings),
      '',
      ...metricsTable(summary),
    ],
  ];
  if (summary.warnings.length) sections.push(['## Warnings', ...summary.warnings.map((w) => `- ${w}`)]);
  const reported = new Set();
  const add = (name, lines) => {
    sections.push(lines);
    for (const id of REPORTED_BY[name]) reported.add(id);
  };
  if (struggling('fcp', 'lcp', 'si')) add('loading', lcpSection(summary));
  if (summary.mainThread.longTaskMs >= 200) add('mainThread', mainThreadSection(summary));
  if (struggling('cls')) add('shifts', shiftSection(summary));
  const unused = summary.scripts.reduce((sum, s) => sum + s.unusedBytes, 0);
  if (struggling('fcp', 'lcp', 'tbt', 'si') && unused > 50 * 1024) add('scripts', scriptSection(summary));
  if (struggling('fcp', 'lcp', 'tbt', 'si') && summary.thirdParties.length) {
    add('thirdParties', ['## Third parties', ...summary.thirdParties.map((t) => `- ${t.name}: ${kib(t.bytes)}, ${t.mainThreadMs} ms on the main thread`)]);
  }
  const rest = summary.insights.filter((insight) => !reported.has(insight.id));
  if (rest.length) sections.push(insightSection(rest, summary.renderBlocking));
  return sections.map((lines) => lines.join('\n')).join('\n\n');
}

export function formatComparison(result, beforeName, afterName) {
  const sections = [[`# ${beforeName} → ${afterName}`]];
  if (result.warnings.length) sections.push(['## Warnings', ...result.warnings.map((w) => `- ${w}`)]);
  sections.push([
    '| Metric | Before | After | Change | Verdict | p |',
    '| :- | -: | -: | -: | :- | -: |',
    ...Object.entries(result.metrics).map(([key, m]) =>
      `| ${label(key)} | ${value(key, m.before)} | ${value(key, m.after)} | ${m.delta > 0 ? '+' : ''}${value(key, m.delta)} | ${m.verdict} | ${m.p} |`),
  ]);
  const changed = Object.entries(result.transfer).filter(([, t]) => Math.abs(t.after - t.before) >= 1024);
  if (changed.length) {
    sections.push(['## Transferred', ...changed.map(([type, t]) => `- ${type}: ${kib(t.before)} → ${kib(t.after)}`)]);
  }
  return sections.map((lines) => lines.join('\n')).join('\n\n');
}
