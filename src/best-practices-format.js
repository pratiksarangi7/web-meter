import { clean, code, count, formatRuleComparison, join, score } from './a11y-format.js';

const MAX_FINDINGS = 8;

const LIMITS = 'This covers one page as it first loads. Errors and deprecated calls that need a click, a login or another route were not seen. Lighthouse cannot see a React `onPaste` handler that blocks pasting, so search the code for those. A score of 100 does not mean the page is secure.';
const FIXED = 'Make sure the cause was changed, because an error that depends on timing can also just not happen, and removed elements count too';

function placeOf({ file, line, url, position }) {
  if (file) return ` at ${code(`${file}:${line}`)}`;
  return url ? ` at ${code(position ? `${url}:${position}` : url)}` : '';
}

export function findingLines(findings, allDevices) {
  const lines = findings.slice(0, MAX_FINDINGS).flatMap((finding) => {
    const notes = [
      ...(finding.count > 1 ? [`${finding.count} times`] : []),
      ...(finding.devices.length < allDevices.length ? [`${finding.devices.join(', ')} only`] : []),
    ];
    return [
      `- ${clean(finding.text, 300) || (finding.file || finding.url || finding.snippet ? 'Found' : 'Applies to the whole page')}${placeOf(finding)}${notes.length ? ` (${notes.join(', ')})` : ''}`,
      ...(finding.snippet ? [`  - ${code(finding.snippet)} at ${code(finding.selector)}`] : []),
    ];
  });
  const hidden = findings.length - MAX_FINDINGS;
  return hidden > 0 ? [...lines, `- and ${count(hidden, 'more finding')}, listed in summary.json`] : lines;
}

export function ruleLines(rule, devices) {
  const lost = Object.entries(rule.pointsLost).map(([device, points]) => `${points} on ${device}`).join(', ');
  return [
    `### ${rule.title} [${rule.id}]`,
    ...(rule.scored ? [`Points lost: ${lost}`] : []),
    ...findingLines(rule.elements, devices),
  ];
}

export function formatBestPracticesSummary(summary) {
  const { devices, lighthouse } = summary.settings;
  const scored = summary.rules.filter((rule) => rule.scored);
  const headers = summary.rules.filter((rule) => rule.header);
  const unscored = summary.rules.filter((rule) => !rule.scored && !rule.header);
  const sections = [[
    `# Best practices of ${summary.url}`,
    `${devices.join(' and ')}, Lighthouse ${lighthouse}`,
    '',
    `Score: ${devices.map((device) => `**${score(summary.scores[device])}** ${device}`).join(', ')}`,
    '',
    LIMITS,
  ]];
  if (summary.warnings.length) sections.push(['## Warnings', ...summary.warnings.map((w) => `- ${w}`)]);
  sections.push(['## Failures', scored.length
    ? 'A check gives its points back only when nothing fails it.'
    : `None of the scored checks failed.${summary.errored.length ? ' Some did not run: see Warnings.' : ''}`]);
  for (const rule of scored) sections.push(ruleLines(rule, devices));
  if (unscored.length) {
    sections.push(['## Findings that do not affect the score']);
    for (const rule of unscored) sections.push(ruleLines(rule, devices));
  }
  if (headers.length) {
    sections.push(['## Security headers', 'These do not affect the score. They are set on the server or host, not in React.']);
    for (const rule of headers) sections.push(ruleLines(rule, devices));
  }
  return join(sections);
}

export const formatBestPracticesComparison = (result, beforeName, afterName) => formatRuleComparison(result, beforeName, afterName, {
  linesOf: findingLines, limits: LIMITS, fixedNote: FIXED,
});
