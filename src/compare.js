import { METRICS } from './summarize.js';
import { rankSumPValue } from './stats.js';

// Changes smaller than these aren't worth reporting, however consistent they are.
const FLOOR = { fcp: 100, lcp: 100, si: 100, tbt: 50, cls: 0.01, score: 2 };
const RELATIVE_FLOOR = 0.03;
const SIGNIFICANCE = 0.05;

function judge(key, before, after) {
  const delta = after.median - before.median;
  const floor = Math.max(FLOOR[key], key === 'score' ? 0 : RELATIVE_FLOOR * before.median);
  const p = rankSumPValue(before.values, after.values);
  let verdict = 'no change';
  if (Math.abs(delta) >= floor) {
    const better = key === 'score' ? delta > 0 : delta < 0;
    if (p > SIGNIFICANCE) verdict = 'inconclusive';
    else verdict = better ? 'improved' : 'regressed';
  }
  return { before: before.median, after: after.median, delta: Number(delta.toFixed(3)), verdict, p: Number(p.toFixed(3)) };
}

function findWarnings(before, after) {
  const warnings = [];
  const where = (summary) => new URL(summary.url).pathname + new URL(summary.url).search;
  if (where(before) !== where(after)) {
    warnings.push(`Different pages: ${before.url} and ${after.url}. These results can't be compared.`);
  }
  for (const key of ['formFactor', 'throttling', 'lighthouse']) {
    if (before.settings[key] !== after.settings[key]) {
      warnings.push(`Different ${key}: ${before.settings[key]} and ${after.settings[key]}. These results can't be compared.`);
    }
  }
  if (JSON.stringify(before.fingerprint) === JSON.stringify(after.fingerprint)) {
    warnings.push('Both measurements loaded exactly the same files. If you changed the code, rebuild and restart the server, then measure again.');
  }
  const speed = after.benchmarkIndex / before.benchmarkIndex;
  if (speed < 0.8 || speed > 1.25) {
    warnings.push(`This machine was ${speed < 1 ? 'slower' : 'faster'} during the second measurement (CPU benchmark ${before.benchmarkIndex}, then ${after.benchmarkIndex}). Timing changes may come from that.`);
  }
  return warnings;
}

export function compare(before, after) {
  const metrics = { score: judge('score', before.score, after.score) };
  for (const { key } of METRICS) {
    if (before.metrics[key] && after.metrics[key]) {
      metrics[key] = judge(key, before.metrics[key], after.metrics[key]);
    }
  }
  const types = [...new Set([...Object.keys(before.transfer), ...Object.keys(after.transfer)])];
  return {
    warnings: findWarnings(before, after),
    metrics,
    transfer: Object.fromEntries(types.map((type) => [type, {
      before: before.transfer[type] ?? 0,
      after: after.transfer[type] ?? 0,
    }])),
  };
}
