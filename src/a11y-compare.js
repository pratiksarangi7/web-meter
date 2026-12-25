import { elementKey } from './a11y.js';

// How to recognise an element after an edit, most certain first. Wrapping something changes paths
// and selectors, and renaming a class changes selectors and snippets, so no single one is enough.
const IDENTITIES = [
  (e) => [e.path, e.snippet, e.label],
  (e) => [e.selector, e.snippet, e.label],
  (e) => [e.snippet, e.label],
  (e) => [e.path],
].map((identity) => (element) => JSON.stringify(identity(element)));

/** Pair up the elements in two lists. Each is used once, so lookalikes are counted correctly. */
function matchElements(before, after) {
  const pairs = [];
  let left = before;
  let right = after;
  for (const identity of IDENTITIES) {
    const waiting = Map.groupBy(right, identity);
    const unmatched = [];
    for (const element of left) {
      const match = waiting.get(identity(element))?.shift();
      if (match) pairs.push(match);
      else unmatched.push(element);
    }
    left = unmatched;
    right = [...waiting.values()].flat();
  }
  return { pairs, onlyBefore: left, onlyAfter: right };
}

function elementsOf(rules, id, device) {
  return rules.find((rule) => rule.id === id)?.elements.filter((element) => element.devices.includes(device)) ?? [];
}

/** Judge one rule on one device. */
function judge(before, after, id, device) {
  const failing = matchElements(elementsOf(before.rules, id, device), elementsOf(after.rules, id, device));
  const undecided = matchElements(elementsOf(before.undecided, id, device), elementsOf(after.undecided, id, device));
  // Moving between "fails" and "can't tell" is neither a fix nor a new problem.
  const lostSight = matchElements(failing.onlyBefore, undecided.onlyAfter);
  const confirmed = matchElements(undecided.onlyBefore, failing.onlyAfter);
  const didNotRun = after.errored.some((audit) => audit.id === id && audit.device === device);
  return {
    fixed: didNotRun ? [] : lostSight.onlyBefore,
    unverified: didNotRun ? failing.onlyBefore : lostSight.pairs,
    remaining: failing.pairs,
    new: confirmed.onlyAfter,
    confirmed: confirmed.pairs,
    settled: didNotRun ? [] : confirmed.onlyBefore,
    undecided: [...undecided.pairs, ...(didNotRun ? [] : lostSight.onlyAfter)],
  };
}

function findWarnings(before, after, devices, rules) {
  const warnings = [];
  const where = (url) => new URL(url).pathname + new URL(url).search + new URL(url).hash;
  if (where(before.url) !== where(after.url) || where(before.finalUrl) !== where(after.finalUrl)) {
    warnings.push(`Different pages: ${before.finalUrl} and ${after.finalUrl}. These results can't be compared.`);
  }
  if (before.settings.lighthouse !== after.settings.lighthouse) {
    warnings.push(`Different Lighthouse versions: ${before.settings.lighthouse} and ${after.settings.lighthouse}. Their checks may differ.`);
  }
  const skipped = [...new Set([...before.settings.devices, ...after.settings.devices])].filter((device) => !devices.includes(device));
  if (skipped.length) warnings.push(`Only one side measured ${skipped.join(' and ')}, so that was left out.`);
  for (const { id, device } of before.errored) {
    warnings.push(`The ${id} check didn't run on ${device} the first time, so anything new there may be old.`);
  }
  for (const rule of rules) {
    if (rule.fixed.length && rule.new.length) {
      warnings.push(`${rule.id} has both fixed and new elements. They may be the same elements, changed too much to recognise.`);
    }
    // Lighthouse also calls an unscored check "not applicable" when it passes, so it says nothing there.
    const gone = devices.filter((device) => rule.scored && rule.fixed.some((element) => element.devices.includes(device))
      && after.notApplicable[device].includes(rule.id));
    if (gone.length) {
      warnings.push(`${rule.id} no longer finds anything to check on ${gone.join(' and ')}. Make sure the elements were fixed, not removed or missing because the page broke.`);
    }
  }
  const changed = rules.some((rule) => ['fixed', 'new', 'unverified', 'confirmed', 'settled'].some((status) => rule[status].length));
  if (!changed && rules.length) {
    warnings.push('Nothing changed. If you edited the code, make sure the server is serving the new version.');
  }
  return warnings;
}

const STATUSES = ['fixed', 'unverified', 'remaining', 'new', 'confirmed', 'settled', 'undecided'];

export function compareA11y(before, after) {
  const devices = before.settings.devices.filter((device) => after.settings.devices.includes(device));
  if (!devices.length) throw new Error('These results share no device, so there is nothing to compare');
  // Failing rules last: only they know whether the check is scored.
  const known = new Map([before.undecided, after.undecided, before.rules, after.rules].flat().map((rule) => [rule.id, rule]));
  const rules = [...known.values()].map(({ id, title, scored = false }) => {
    const byStatus = Object.fromEntries(STATUSES.map((status) => [status, new Map()]));
    for (const device of devices) {
      for (const [status, elements] of Object.entries(judge(before, after, id, device))) {
        for (const element of elements) {
          const seen = byStatus[status].get(elementKey(element)) ?? { ...element, devices: [] };
          seen.devices.push(device);
          byStatus[status].set(elementKey(element), seen);
        }
      }
    }
    return { id, title, scored, ...Object.fromEntries(STATUSES.map((status) => [status, [...byStatus[status].values()]])) };
  }).filter((rule) => STATUSES.some((status) => rule[status].length));
  return {
    warnings: findWarnings(before, after, devices, rules),
    devices,
    scores: Object.fromEntries(devices.map((device) => [device, { before: before.scores[device], after: after.scores[device] }])),
    rules,
  };
}
