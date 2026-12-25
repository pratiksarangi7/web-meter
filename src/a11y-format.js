const MAX_GROUPS = 8;
const MAX_LABELS = 5;
const MAX_REASONS = 2;

const LIMITS = 'Automated checks find only some accessibility problems, so a score of 100 does not mean the page is accessible or meets WCAG. This covers one page as it first loads: menus, dialogs, iframes, content that appears more than a few seconds after loading and anything behind a login were not checked.';

export const clean = (text, length = 160) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, length);
export const code = (text) => `\`${clean(text, 220)}\``;
export const join = (sections) => sections.map((lines) => lines.join('\n')).join('\n\n');
export const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
export const score = (n) => (n === null ? 'unknown' : String(n));

/** Checks with many ways to pass list every one that wasn't used, which says little after the first few. */
function reasonText(reasons) {
  const more = reasons.length - MAX_REASONS;
  const shown = reasons.slice(0, MAX_REASONS).map((reason) => clean(reason, 260)).join('; ');
  return more > 0 ? `${shown}; and ${more} more in summary.json` : shown;
}

/** Elements that look the same usually come from one component, so show them as one line. */
function elementLines(elements, allDevices) {
  const groups = [...Map.groupBy(elements, (e) => JSON.stringify([e.selector, e.snippet, e.reasons, e.related, e.devices])).values()];
  const lines = groups.slice(0, MAX_GROUPS).flatMap((group) => {
    const [first] = group;
    const labels = [...new Set(group.map((e) => clean(e.label, 40)).filter((label) => label && !first.snippet?.includes(label)))];
    const more = labels.length > MAX_LABELS ? ', …' : '';
    return [
      `- ${group.length > 1 ? `${group.length} × ` : ''}${code(first.snippet)} at ${code(first.selector)}${first.devices.length < allDevices.length ? ` (${first.devices.join(', ')} only)` : ''}`,
      ...(labels.length ? [`  - Text: ${labels.slice(0, MAX_LABELS).map((label) => `"${label}"`).join(', ')}${more}`] : []),
      ...(first.reasons.length ? [`  - ${reasonText(first.reasons)}`] : []),
      ...(first.related.length ? [`  - Involves: ${first.related.map(code).join(', ')}`] : []),
    ];
  });
  const hidden = groups.slice(MAX_GROUPS).flat().length;
  return hidden ? [...lines, `- and ${count(hidden, 'more element')}, listed in summary.json`] : lines;
}

function ruleLines(rule, devices) {
  const lost = Object.entries(rule.pointsLost).map(([device, points]) => `${points} on ${device}`).join(', ');
  return [
    `### ${rule.title} [${rule.id}]`,
    `${count(rule.elements.length, 'element')}${rule.scored ? `. Points lost: ${lost}` : ''}`,
    ...elementLines(rule.elements, devices),
  ];
}

export function formatA11ySummary(summary) {
  const { devices, lighthouse } = summary.settings;
  const scored = summary.rules.filter((rule) => rule.scored);
  const unscored = summary.rules.filter((rule) => !rule.scored);
  const sections = [[
    `# Accessibility of ${summary.url}`,
    `${devices.join(' and ')}, Lighthouse ${lighthouse}`,
    '',
    `Score: ${devices.map((device) => `**${score(summary.scores[device])}** ${device}`).join(', ')}`,
    '',
    LIMITS,
  ]];
  if (summary.warnings.length) sections.push(['## Warnings', ...summary.warnings.map((w) => `- ${w}`)]);
  sections.push(['## Failures', scored.length
    ? 'A check gives its points back only when every element passes it.'
    : `None of the scored checks failed.${summary.errored.length ? ' Some did not run: see Warnings.' : ''}`]);
  for (const rule of scored) sections.push(ruleLines(rule, devices));
  if (unscored.length) {
    sections.push(['## Failures that do not affect the score']);
    for (const rule of unscored) sections.push(ruleLines(rule, devices));
  }
  if (summary.undecided.length) {
    sections.push(['## Could not be decided', 'These need a look. Lighthouse does not count them as failures.']);
    for (const rule of summary.undecided) sections.push(ruleLines(rule, devices));
  }
  sections.push(['## Needs a manual check', ...summary.manualChecks.map((title) => `- ${title}`)]);
  return join(sections);
}

const FIXED_ELEMENTS = 'Make sure these still render, because hidden or removed elements count too';

export const formatA11yComparison = (result, beforeName, afterName) => formatRuleComparison(result, beforeName, afterName, {
  linesOf: elementLines, limits: LIMITS, fixedNote: FIXED_ELEMENTS,
});

/** @param {Function} options.linesOf turns a rule's elements into lines, given the devices compared */
export function formatRuleComparison(result, beforeName, afterName, { linesOf, limits, fixedNote }) {
  const total = (status) => result.rules.reduce((sum, rule) => sum + rule[status].length, 0);
  const sections = [[
    `# ${beforeName} → ${afterName}`,
    ...result.devices.map((device) => `- Score on ${device}: ${score(result.scores[device].before)} → ${score(result.scores[device].after)}`),
  ]];
  if (result.warnings.length) sections.push(['## Warnings', ...result.warnings.map((w) => `- ${w}`)]);
  const failing = result.rules.filter((rule) => ['fixed', 'remaining', 'new', 'confirmed', 'unverified'].some((status) => rule[status].length));
  if (failing.length) {
    sections.push([
      '| Check | Fixed | Remaining | New | Unverified |',
      '| :- | -: | -: | -: | -: |',
      ...failing.map((rule) => `| ${rule.id} | ${rule.fixed.length} | ${rule.remaining.length} | ${rule.new.length + rule.confirmed.length} | ${rule.unverified.length} |`),
      `| **Total** | ${total('fixed')} | ${total('remaining')} | ${total('new') + total('confirmed')} | ${total('unverified')} |`,
      ...(result.devices.length > 1 ? ['', 'Anything that changed on only one device is counted in two columns.'] : []),
    ]);
  } else sections.push(['No failures in either result.']);
  for (const [status, heading] of [
    ['new', '## New'],
    ['confirmed', '## New, but could not be decided before, so it may be an old problem'],
    ['remaining', '## Remaining'],
    ['unverified', '## Unverified: no longer reported, but the check could not decide or did not run'],
    ['undecided', '## Still could not be decided'],
    ['settled', '## Could not be decided before, no longer reported'],
    ['fixed', `## Fixed: no longer reported. ${fixedNote}`],
  ]) {
    const lines = result.rules.filter((rule) => rule[status].length)
      .flatMap((rule) => [`### ${rule.id}`, ...linesOf(rule[status], result.devices)]);
    if (lines.length) sections.push([heading, ...lines]);
  }
  sections.push([limits]);
  return join(sections);
}
