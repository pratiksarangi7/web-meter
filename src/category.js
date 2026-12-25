import { mergeDevices } from './a11y.js';

/**
 * Condense one Lighthouse result per device into what fails, for categories read from Lighthouse's
 * own audits. Findings are kept in `elements`, as for accessibility, so all are compared by the same code.
 *
 * @param {Array<{device: string, lhr: object}>} results
 * @param {string} category Lighthouse's id for it
 * @param {Function} options.failingRules one result → the checks that fail and their findings
 * @param {Function} options.findWarnings (results, rules, failedToRun) → every warning, given the ones about checks that didn't run
 * @param {Function} options.keyOf tells findings within one result apart
 */
export function summarizeCategory(results, category, { failingRules, findWarnings, keyOf }) {
  const [{ lhr }] = results;
  const audits = (result, mode) => result.lhr.categories[category].auditRefs
    .map(({ id }) => result.lhr.audits[id]).filter((audit) => audit.scoreDisplayMode === mode);
  const rules = mergeDevices(results, failingRules, keyOf);
  const errored = results.flatMap((result) => audits(result, 'error')
    .map(({ id, errorMessage }) => ({ id, device: result.device, message: errorMessage })));
  const failedToRun = errored.map(({ id, device, message }) => `The ${id} check failed to run on ${device} (${message}), so its result is unknown.`);
  return {
    version: 1,
    category,
    url: lhr.requestedUrl,
    finalUrl: lhr.finalDisplayedUrl,
    measuredAt: lhr.fetchTime,
    settings: { devices: results.map(({ device }) => device), lighthouse: lhr.lighthouseVersion },
    warnings: [...new Set(findWarnings(results, rules, failedToRun))],
    scores: Object.fromEntries(results.map((result) => {
      const { score } = result.lhr.categories[category];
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

/** The most a check can take off the score, given the checks that ran. */
export function pointsOf(lhr, category) {
  const { auditRefs } = lhr.categories[category];
  const total = auditRefs.filter(({ id }) => Number.isFinite(lhr.audits[id].score))
    .reduce((sum, ref) => sum + ref.weight, 0) || 1;
  return (weight) => Number(((weight / total) * 100).toFixed(1));
}
