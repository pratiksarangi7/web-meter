import { devToolsWarning, redirectWarning } from './warnings.js';

export const round = (value) => Number(value.toFixed(1));

/** The same place can hold different elements on each device, so the path alone isn't enough. */
export const elementKey = (element) => JSON.stringify([element.path, element.snippet]);

/** axe's "Fix any of the following" text as a list of reasons. */
function readReasons(text = '') {
  return text.split('\n').map((line) => line.trim())
    .filter((line) => line && !/^Fix (any|all) of the following:$/.test(line));
}

function toElement({ node, failureSummary, relatedNodes = [] }) {
  return {
    path: node.devtoolsNodePath,
    selector: node.selector,
    snippet: node.snippet,
    // Lighthouse falls back to the selector when an element has no text.
    label: node.nodeLabel === node.selector ? '' : node.nodeLabel ?? '',
    reasons: readReasons(failureSummary),
    related: relatedNodes.map((related) => related.snippet),
  };
}

/** The checks Lighthouse shows. It hides a few that it considers unreliable. */
const visibleRefs = (lhr) => lhr.categories.accessibility.auditRefs.filter((ref) => ref.group !== 'hidden');

// Read from axe's results, not the audits: for unscored checks, those mix failures with undecided elements.
function failingRules({ lhr, axe }) {
  const refs = visibleRefs(lhr);
  const total = refs.filter((ref) => Number.isFinite(lhr.audits[ref.id].score))
    .reduce((sum, ref) => sum + ref.weight, 0) || 1;
  return refs.flatMap(({ id, weight }) => {
    const rule = axe.violations.find((violation) => violation.id === id);
    if (!rule) return [];
    // An unscored audit keeps its passing title even when it finds something.
    const title = lhr.audits[id].score === 0 ? lhr.audits[id].title : rule.help;
    return [{ id, title, scored: weight > 0, pointsLost: round((weight / total) * 100), elements: rule.nodes.map(toElement) }];
  });
}

/** Checks axe started but couldn't settle, such as contrast over an image. Lighthouse passes these silently. */
function undecidedRules({ lhr, axe }) {
  const visible = new Set(visibleRefs(lhr).map((ref) => ref.id));
  return axe.incomplete.filter((rule) => visible.has(rule.id) && !rule.error)
    .map((rule) => ({ id: rule.id, title: rule.help, elements: rule.nodes.map(toElement) }));
}

/** Combine each device's rules, so an element that fails on both is listed once. */
export function mergeDevices(results, findRules, keyOf = elementKey) {
  const rules = new Map();
  for (const result of results) {
    for (const { elements, pointsLost, ...rule } of findRules(result)) {
      const merged = rules.get(rule.id) ?? { ...rule, pointsLost: {}, elements: new Map() };
      if (pointsLost !== undefined) merged.pointsLost[result.device] = pointsLost;
      for (const element of elements) {
        const seen = merged.elements.get(keyOf(element)) ?? { ...element, devices: [] };
        seen.devices.push(result.device);
        merged.elements.set(keyOf(element), seen);
      }
      rules.set(rule.id, merged);
    }
  }
  const worst = (rule) => Math.max(0, ...Object.values(rule.pointsLost));
  return [...rules.values()]
    .map((rule) => ({ ...rule, elements: [...rule.elements.values()] }))
    .sort((a, b) => worst(b) - worst(a));
}

function findWarnings(results, rules, errored) {
  const warnings = new Set();
  for (const { lhr } of results) {
    const redirect = redirectWarning(lhr);
    if (redirect) warnings.add(redirect);
    for (const warning of lhr.runWarnings ?? []) warnings.add(`Lighthouse: ${warning}`);
  }
  for (const { id, device, message } of errored) {
    warnings.add(`The ${id} check failed to run on ${device} (${message}), so its result is unknown.`);
  }
  const frames = [...new Set(results.flatMap(({ axe }) => axe.frames ?? []))];
  if (frames.length) {
    warnings.add(`Nothing inside these iframes was checked: ${frames.map((url) => url.slice(0, 160)).join(', ')}. If they are yours, measure their URLs separately.`);
  }
  const devTools = devToolsWarning(rules.flatMap((rule) => rule.elements));
  if (devTools) warnings.add(devTools);
  return [...warnings];
}

/**
 * Condense one Lighthouse accessibility result per device into the elements that fail.
 *
 * @param {Array<{device: string, lhr: object, axe: object}>} results `axe` is the Accessibility artifact
 */
export function summarizeA11y(results) {
  const [{ lhr }] = results;
  const audits = ({ lhr: { audits: all } }, mode) => Object.values(all).filter((audit) => audit.scoreDisplayMode === mode);
  const rules = mergeDevices(results, failingRules);
  const errored = results.flatMap((result) => audits(result, 'error')
    .map(({ id, errorMessage }) => ({ id, device: result.device, message: errorMessage })));
  return {
    version: 1,
    category: 'accessibility',
    url: lhr.requestedUrl,
    finalUrl: lhr.finalDisplayedUrl,
    measuredAt: lhr.fetchTime,
    settings: { devices: results.map(({ device }) => device), lighthouse: lhr.lighthouseVersion },
    warnings: findWarnings(results, rules, errored),
    scores: Object.fromEntries(results.map((result) => {
      const { score } = result.lhr.categories.accessibility;
      return [result.device, score === null ? null : Math.round(score * 100)];
    })),
    rules,
    undecided: mergeDevices(results, undecidedRules),
    errored: errored.map(({ id, device }) => ({ id, device })),
    notApplicable: Object.fromEntries(results.map((result) => [
      result.device, audits(result, 'notApplicable').map((audit) => audit.id),
    ])),
    manualChecks: audits(results[0], 'manual').map((audit) => audit.title),
  };
}
