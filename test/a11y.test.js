import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareA11y } from '../src/a11y-compare.js';
import { formatA11yComparison, formatA11ySummary } from '../src/a11y-format.js';
import { summarizeA11y } from '../src/a11y.js';

const WEIGHTS = { 'button-name': 10, 'color-contrast': 7, 'image-alt': 10, 'empty-heading': 0, 'td-has-header': 0 };

function node(path, { selector = 'main > button', snippet = '<button class="icon">', label = '', why = 'no name', related = [] } = {}) {
  return {
    node: { devtoolsNodePath: path, selector, snippet, nodeLabel: label || selector },
    failureSummary: `Fix any of the following:\n  ${why}`,
    relatedNodes: related.map((text) => ({ snippet: text })),
  };
}

const axeRules = (byId) => Object.entries(byId).map(([id, nodes]) => ({ id, help: `Help for ${id}`, nodes }));

/** One device's result. `failing` and `undecided` map a rule to its nodes; every other rule passes unless overridden in `audits`. */
function run(device, failing = {}, { audits = {}, undecided = {}, frames = [], ...lhr } = {}) {
  const url = 'http://localhost:3000/';
  return {
    device,
    axe: { violations: axeRules(failing), incomplete: axeRules(undecided), frames },
    lhr: {
      requestedUrl: url,
      finalDisplayedUrl: url,
      lighthouseVersion: '13.0.0',
      categories: {
        accessibility: {
          score: 0.5,
          auditRefs: Object.entries(WEIGHTS).map(([id, weight]) => ({ id, weight, group: id === 'td-has-header' ? 'hidden' : 'a11y' })),
        },
      },
      audits: Object.fromEntries(Object.entries(WEIGHTS).map(([id, weight]) => {
        // As in Lighthouse: an unscored check has no score, and doesn't apply when it finds nothing.
        const informative = { score: null, scoreDisplayMode: failing[id] ? 'informative' : 'notApplicable' };
        const scored = { score: failing[id] ? 0 : 1, scoreDisplayMode: 'binary' };
        return [id, { id, title: `Title of ${id}`, ...(weight ? scored : informative), ...audits[id] }];
      })),
      ...lhr,
    },
  };
}

const summaryOf = (...args) => summarizeA11y([run('mobile', ...args)]);
const counts = (result, id) => {
  const rule = result.rules.find((r) => r.id === id);
  return rule && ['fixed', 'remaining', 'new', 'unverified'].map((status) => rule[status].length).join(' ');
};

test('an element failing on both devices is listed once', () => {
  const { rules } = summarizeA11y([
    run('mobile', { 'button-name': [node('1'), node('2')] }),
    run('desktop', { 'button-name': [node('1')] }),
  ]);
  assert.deepEqual(rules[0].elements.map((e) => e.devices), [['mobile', 'desktop'], ['mobile']]);
});

test('points lost are a share of the checks that applied', () => {
  const notApplicable = { score: null, scoreDisplayMode: 'notApplicable' };
  const { rules } = summaryOf({ 'button-name': [node('1')] }, { audits: { 'image-alt': notApplicable } });
  assert.equal(rules[0].pointsLost.mobile, 58.8);
});

test('unscored failures are kept apart and hidden checks are dropped', () => {
  const summary = summaryOf({ 'empty-heading': [node('1')], 'td-has-header': [node('2')] });
  assert.deepEqual(summary.rules.map((rule) => [rule.id, rule.scored]), [['empty-heading', false]]);
  assert.match(formatA11ySummary(summary), /None of the scored checks failed[^]*do not affect the score[^]*Help for empty-heading/);
});

test('reports what axe could not decide', () => {
  const summary = summaryOf({}, { undecided: { 'color-contrast': [node('1'), node('2')], 'td-has-header': [node('3')] } });
  assert.deepEqual(summary.undecided.map((rule) => [rule.id, rule.elements.length]), [['color-contrast', 2]]);
});

test('lookalike elements are grouped with their text', () => {
  const report = formatA11ySummary(summaryOf({ 'button-name': [node('1', { label: 'One' }), node('2', { label: 'Two' })] }));
  assert.match(report, /- 2 × `<button class="icon">`[^\n]*\n {2}- Text: "One", "Two"\n {2}- no name/);
});

test('warns about redirects, failed checks, iframes and dev server overlays', () => {
  const summary = summaryOf({ 'button-name': [node('1,BODY,3,NEXTJS-PORTAL,a')] }, {
    finalDisplayedUrl: 'http://localhost:3000/#/login',
    frames: ['http://localhost:3000/map'],
    audits: { 'image-alt': { score: null, scoreDisplayMode: 'error', errorMessage: 'boom' } },
  });
  assert.equal(summary.warnings.length, 4);
});

test('counts partial progress that the score hides', () => {
  const before = summaryOf({ 'button-name': [node('1'), node('2'), node('3')] });
  const result = compareA11y(before, summaryOf({ 'button-name': [node('2')] }));
  assert.equal(counts(result, 'button-name'), '2 1 0 0');
});

test('recognises elements that were wrapped or had a class renamed', () => {
  const before = summaryOf({ 'button-name': [node('1', { label: 'A' }), node('2', { label: 'B' })] });
  const after = summaryOf({
    'button-name': [node('9', { selector: 'section > button', label: 'A' }), node('2', { selector: 'button.x1', snippet: '<button class="x1">', label: 'B' })],
  });
  assert.equal(counts(compareA11y(before, after), 'button-name'), '0 2 0 0');
});

test('a new failure is reported', () => {
  const result = compareA11y(summaryOf(), summaryOf({ 'image-alt': [node('1')] }));
  assert.equal(counts(result, 'image-alt'), '0 0 1 0');
  assert.match(formatA11yComparison(result, 'a', 'b'), /## New\n### image-alt/);
});

test('fixed on one device but not the other', () => {
  const both = summarizeA11y([run('mobile', { 'button-name': [node('1')] }), run('desktop', { 'button-name': [node('1')] })]);
  const after = summarizeA11y([run('mobile'), run('desktop', { 'button-name': [node('1')] })]);
  const [rule] = compareA11y(both, after).rules;
  assert.deepEqual(rule.fixed[0].devices, ['mobile']);
  assert.deepEqual(rule.remaining[0].devices, ['desktop']);
});

test('a failure is not fixed if the check stopped running or can no longer tell', () => {
  const before = summaryOf({ 'color-contrast': [node('1'), node('2'), node('3')] });
  const errored = summaryOf({}, { audits: { 'color-contrast': { score: null, scoreDisplayMode: 'error', errorMessage: 'boom' } } });
  const unsure = summaryOf({}, { undecided: { 'color-contrast': [node('1'), node('2')] } });
  assert.equal(counts(compareA11y(before, errored), 'color-contrast'), '0 0 0 3');
  assert.equal(counts(compareA11y(before, unsure), 'color-contrast'), '1 0 0 2');
});

test('warns when the comparison cannot be trusted', () => {
  const before = summaryOf({ 'button-name': [node('1')] });
  const warnings = (after) => compareA11y(before, after).warnings.join('\n');
  assert.equal(warnings(summaryOf()), '');
  assert.match(warnings(before), /Nothing changed/);
  assert.match(warnings(summaryOf({}, { finalDisplayedUrl: 'http://localhost:3000/login' })), /Different pages/);
  assert.match(warnings(summaryOf({}, { audits: { 'button-name': { score: null, scoreDisplayMode: 'notApplicable' } } })), /not removed/);
  assert.throws(() => compareA11y(before, summarizeA11y([run('desktop')])), /share no device/);
});

test('different elements in the same place on each device are both kept', () => {
  const at = (name) => ({ 'button-name': [node('1', { snippet: `<button class="${name}">` })] });
  const before = summarizeA11y([run('mobile', at('menu')), run('desktop', at('search'))]);
  assert.equal(before.rules[0].elements.length, 2);
  assert.equal(counts(compareA11y(before, summarizeA11y([run('mobile'), run('desktop')])), 'button-name'), '2 0 0 0');
});

test('an unscored check keeps failures and undecided elements apart', () => {
  const before = summaryOf({ 'empty-heading': [node('1'), node('2')] });
  const after = summaryOf({ 'empty-heading': [node('1')] }, { undecided: { 'empty-heading': [node('2')] } });
  assert.equal(counts(compareA11y(before, after), 'empty-heading'), '0 1 0 1');
});

test('fixing an unscored check does not look like its elements vanished', () => {
  assert.deepEqual(compareA11y(summaryOf({ 'empty-heading': [node('1')] }), summaryOf()).warnings, []);
});

test('follows elements that were undecided before', () => {
  const before = summaryOf({}, { undecided: { 'color-contrast': [node('1'), node('2'), node('3')] } });
  const after = summaryOf({ 'color-contrast': [node('1')] }, { undecided: { 'color-contrast': [node('2')] } });
  const [rule] = compareA11y(before, after).rules;
  assert.deepEqual(['new', 'confirmed', 'undecided', 'settled'].map((status) => rule[status].map((e) => e.path).join()), ['', '1', '2', '3']);
});

test('an element that stays undecided does not hide a fix to a lookalike', () => {
  const undecided = { 'color-contrast': [node('1')] };
  const result = compareA11y(summaryOf({ 'color-contrast': [node('2')] }, { undecided }), summaryOf({}, { undecided }));
  assert.equal(counts(result, 'color-contrast'), '1 0 0 0');
});

test('fixing one element and breaking another is not "nothing changed"', () => {
  const before = summaryOf({ 'button-name': [node('1', { snippet: '<button id="a">' })] });
  const after = summaryOf({ 'button-name': [node('2', { snippet: '<button id="b">' })] });
  assert.equal(counts(compareA11y(before, after), 'button-name'), '1 0 1 0');
});

test('lists fixed elements, related elements and long reasons', () => {
  const why = ['one', 'two', 'three'].join('\n  ');
  const before = summaryOf({ 'button-name': [node('1', { why, related: ['<a href="/x">'] })] });
  assert.match(formatA11yComparison(compareA11y(before, summaryOf()), 'a', 'b'), /## Fixed[^]*one; two; and 1 more[^]*Involves: `<a href="\/x">`/);
});
