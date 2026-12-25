import { elementKey } from './a11y.js';

// How to recognise an element after an edit, most certain first. Wrapping something changes paths
// and selectors, and renaming a class changes selectors and snippets, so no single one is enough.
const IDENTITIES = [
  (e) => [e.path, e.snippet, e.label],
  (e) => [e.selector, e.snippet, e.label],
  (e) => [e.snippet, e.label],
  (e) => [e.path],
];

/** Pair elements that look the same: in order, or the closest ones first if there is a way to tell. */
function pairAlike(before, after, distance) {
  if (!distance || (before.length === 1 && after.length === 1)) {
    return before.slice(0, after.length).map((element, i) => [element, after[i]]);
  }
  const options = before.flatMap((b) => after.map((a) => ({ b, a, apart: distance(b, a) }))).sort((x, y) => x.apart - y.apart);
  const used = new Set();
  return options.flatMap(({ b, a }) => {
    if (used.has(b) || used.has(a)) return [];
    used.add(b).add(a);
    return [[b, a]];
  });
}

/** Pair up the elements in two lists. Each is used once, so lookalikes are counted correctly. */
function matchElements(before, after, { identities, distance }) {
  const pairs = [];
  let left = before;
  let right = after;
  for (const identify of identities) {
    const identity = (element) => JSON.stringify(identify(element));
    const waiting = Map.groupBy(right, identity);
    const matches = new Map([...Map.groupBy(left, identity)]
      .flatMap(([key, group]) => pairAlike(group, waiting.get(key) ?? [], distance)));
    const taken = new Set(matches.values());
    pairs.push(...left.filter((element) => matches.has(element)).map((element) => matches.get(element)));
    left = left.filter((element) => !matches.has(element));
    right = [...waiting.values()].flat().filter((element) => !taken.has(element));
  }
  return { pairs, onlyBefore: left, onlyAfter: right };
}

function elementsOf(rules, id, device) {
  return rules.find((rule) => rule.id === id)?.elements.filter((element) => element.devices.includes(device)) ?? [];
}

/** Judge one rule on one device. */
function judge(before, after, id, device, matching) {
  const match = (left, right) => matchElements(left, right, matching);
  const failing = match(elementsOf(before.rules, id, device), elementsOf(after.rules, id, device));
  const undecided = match(elementsOf(before.undecided, id, device), elementsOf(after.undecided, id, device));
  // Moving between "fails" and "can't tell" is neither a fix nor a new problem.
  const lostSight = match(failing.onlyBefore, undecided.onlyAfter);
  const confirmed = match(undecided.onlyBefore, failing.onlyAfter);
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

/** Everything a summary lists on these devices, in a form that can be compared. */
function listed(summary, devices, keyOf) {
  return [...summary.rules, ...summary.undecided].flatMap((rule) => rule.elements
    .filter((element) => element.devices.some((device) => devices.includes(device)))
    .map((element) => `${rule.id} ${keyOf(element)}`)).sort().join('\n');
}

function findWarnings(before, after, devices, rules, keyOf) {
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
      warnings.push(`${rule.id} has both fixed and new entries. They may be the same ones, changed too much to recognise.`);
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
    warnings.push(listed(before, devices, keyOf) === listed(after, devices, keyOf)
      ? 'Nothing changed. If you edited the code, make sure the server is serving the new version.'
      : 'Nothing was fixed or added, but details of what remains changed, so the server is serving different code.');
  }
  return warnings;
}

const STATUSES = ['fixed', 'unverified', 'remaining', 'new', 'confirmed', 'settled', 'undecided'];

export const compareA11y = (before, after) => compareRules(before, after, { identities: IDENTITIES, keyOf: elementKey });

/**
 * Compare two summaries made of rules and the elements that fail them.
 *
 * @param {Function[]} options.identities ways to recognise an element after an edit, most certain first
 * @param {Function} options.keyOf tells elements within one summary apart
 * @param {Function} [options.distance] how far apart two elements that look the same are
 */
export function compareRules(before, after, { identities, keyOf, distance }) {
  const devices = before.settings.devices.filter((device) => after.settings.devices.includes(device));
  if (!devices.length) throw new Error('These results share no device, so there is nothing to compare');
  // Failing rules last: only they know whether the check is scored.
  const known = new Map([before.undecided, after.undecided, before.rules, after.rules].flat().map((rule) => [rule.id, rule]));
  const rules = [...known.values()].map(({ id, title, scored = false }) => {
    const byStatus = Object.fromEntries(STATUSES.map((status) => [status, new Map()]));
    for (const device of devices) {
      for (const [status, elements] of Object.entries(judge(before, after, id, device, { identities, distance }))) {
        for (const element of elements) {
          const seen = byStatus[status].get(keyOf(element)) ?? { ...element, devices: [] };
          seen.devices.push(device);
          byStatus[status].set(keyOf(element), seen);
        }
      }
    }
    return { id, title, scored, ...Object.fromEntries(STATUSES.map((status) => [status, [...byStatus[status].values()]])) };
  }).filter((rule) => STATUSES.some((status) => rule[status].length));
  return {
    warnings: findWarnings(before, after, devices, rules, keyOf),
    devices,
    scores: Object.fromEntries(devices.map((device) => [device, { before: before.scores[device], after: after.scores[device] }])),
    rules,
  };
}
