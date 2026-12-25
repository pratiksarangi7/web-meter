import { formatRuleComparison, join, score } from './a11y-format.js';
import { findingLines, ruleLines } from './best-practices-format.js';

const LIMITS = 'This covers one page, after its JavaScript ran. Lighthouse does not compare that with the HTML the server sends, which is all that some crawlers and most link previews read. It checks that a title and description exist, not that they are good or unique. A score of 100 does not mean the page will rank.';
const FIXED = 'Make sure links and images still render, because removed elements count too';

export function formatSeoSummary(summary) {
  const { devices, lighthouse } = summary.settings;
  const sections = [[
    `# SEO of ${summary.url}`,
    `${devices.join(' and ')}, Lighthouse ${lighthouse}`,
    '',
    `Score: ${devices.map((device) => `**${score(summary.scores[device])}** ${device}`).join(', ')}`,
    '',
    LIMITS,
  ]];
  if (summary.warnings.length) sections.push(['## Warnings', ...summary.warnings.map((w) => `- ${w}`)]);
  sections.push(['## Failures', summary.rules.length
    ? 'A check gives its points back only when nothing fails it.'
    : `None of the checks failed.${summary.errored.length ? ' Some did not run: see Warnings.' : ''}`]);
  for (const rule of summary.rules) sections.push(ruleLines(rule, devices));
  if (summary.manualChecks.length) sections.push(['## Needs a manual check', ...summary.manualChecks.map((title) => `- ${title}`)]);
  return join(sections);
}

export const formatSeoComparison = (result, beforeName, afterName) => formatRuleComparison(result, beforeName, afterName, {
  linesOf: findingLines, limits: LIMITS, fixedNote: FIXED,
});
