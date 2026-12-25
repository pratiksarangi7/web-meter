#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { defaultResultsDir } from './results-dir.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const USAGE = `Usage:
  cli.js measure <url> [options]     Run Lighthouse several times and summarize
  cli.js compare <before> <after>    Judge whether a change made a real difference

Options for measure:
  --category <name>       performance (default), accessibility, best-practices or seo
  --label <name>          Name to save the result under (default: baseline)
  --form-factor <device>  mobile or desktop (default: mobile; the other categories check both)
  --force                 Replace an existing result with the same label

Options for measuring performance:
  --runs <n>              Measured runs, 1 to 10 (default: 5)
  --throttling <method>   devtools (real, default) or simulate (faster, as in
                          PageSpeed Insights, but unreliable for client-rendered apps)
  --no-profile            Skip the extra CPU-profiling run

Options for both:
  --dir <path>            Where results live
                          (default: ~/.web-meter/<project>)`;

const RAW_FILES = ['lighthouse.json', 'lighthouse-mobile.json', 'lighthouse-desktop.json'];

class UsageError extends Error {}

function checkLabel(label) {
  if (!/^[\w-]+$/.test(label)) throw new UsageError(`Invalid label "${label}": use letters, digits, - and _`);
  return label;
}

function checkChoice(name, choice, allowed) {
  if (!allowed.includes(choice)) throw new UsageError(`--${name} must be ${allowed.join(' or ')}`);
  return choice;
}

function checkUrl(input) {
  const url = URL.canParse(input) ? new URL(input) : null;
  if (!url || !/^https?:$/.test(url.protocol)) throw new UsageError(`Not an http(s) URL: ${input}`);
  return url.href;
}

async function loadMeasure() {
  try {
    return await import('./measure.js');
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    throw new Error(`Lighthouse isn't installed. Run: npm ci --prefix "${ROOT}"`);
  }
}

/** Categories that run once per device and list what fails. Loaded on use, because Lighthouse is slow to import. */
const BY_DEVICE = {
  accessibility: {
    measuring: async () => ({
      measure: (await loadMeasure()).measureA11y,
      summarize: (await import('./a11y.js')).summarizeA11y,
      format: (await import('./a11y-format.js')).formatA11ySummary,
    }),
    comparing: async () => ({
      compare: (await import('./a11y-compare.js')).compareA11y,
      format: (await import('./a11y-format.js')).formatA11yComparison,
    }),
  },
  'best-practices': {
    measuring: async () => ({
      measure: (await loadMeasure()).measureBestPractices,
      summarize: (await import('./best-practices.js')).summarizeBestPractices,
      format: (await import('./best-practices-format.js')).formatBestPracticesSummary,
    }),
    comparing: async () => ({
      compare: (await import('./best-practices.js')).compareBestPractices,
      format: (await import('./best-practices-format.js')).formatBestPracticesComparison,
    }),
  },
  seo: {
    measuring: async () => ({
      measure: (await loadMeasure()).measureSeo,
      summarize: (await import('./seo.js')).summarizeSeo,
      format: (await import('./seo-format.js')).formatSeoSummary,
    }),
    comparing: async () => ({
      compare: (await import('./seo.js')).compareSeo,
      format: (await import('./seo-format.js')).formatSeoComparison,
    }),
  },
};

const comparingPerformance = async () => ({
  compare: (await import('./compare.js')).compare,
  format: (await import('./format.js')).formatComparison,
});

async function runMeasure(args, flags) {
  if (args.length !== 1) throw new UsageError('measure takes exactly one URL');
  const url = checkUrl(args[0]);
  const category = checkChoice('category', flags.category, ['performance', ...Object.keys(BY_DEVICE)]);
  const out = path.join(flags.dir, checkLabel(flags.label));
  const run = category === 'performance' ? preparePerformance(url, flags) : prepareByDevice(url, category, flags);
  if (existsSync(path.join(out, 'summary.json')) && !flags.force) {
    throw new UsageError(`"${flags.label}" already exists in ${flags.dir}. Pick another --label, or pass --force to replace it.`);
  }
  const { summary, report, raw } = await run();

  await mkdir(out, { recursive: true });
  await writeFile(path.join(flags.dir, '.gitignore'), '*\n');
  // Performance names its raw files differently, so replacing a result could leave them behind.
  await Promise.all(RAW_FILES.map((name) => rm(path.join(out, name), { force: true })));
  await writeFile(path.join(out, 'summary.json'), JSON.stringify(summary, null, 2));
  for (const [name, lhr] of Object.entries(raw)) await writeFile(path.join(out, name), JSON.stringify(lhr));
  await writeFile(path.join(out, 'summary.md'), `${report}\n`);
  console.log(`${report}\n\nSaved to ${out}/`);
}

/** Check the flags now, and return the function that does the measuring. */
function prepareByDevice(url, category, flags) {
  for (const name of ['runs', 'throttling', 'no-profile']) {
    if (flags[name] !== undefined) throw new UsageError(`--${name} only applies to performance`);
  }
  const device = flags['form-factor'];
  const devices = device === undefined ? ['mobile', 'desktop'] : [checkChoice('form-factor', device, ['mobile', 'desktop'])];
  return async () => {
    const { measure, summarize, format } = await BY_DEVICE[category].measuring();
    const results = await measure(url, { devices, log: (line) => console.error(line) });
    const summary = summarize(results);
    return {
      summary,
      report: format(summary),
      raw: Object.fromEntries(results.map((result) => [`lighthouse-${result.device}.json`, result.lhr])),
    };
  };
}

function preparePerformance(url, flags) {
  const runs = Number(flags.runs ?? 5);
  if (!Number.isInteger(runs) || runs < 1 || runs > 10) throw new UsageError('--runs must be a whole number from 1 to 10');
  const formFactor = checkChoice('form-factor', flags['form-factor'] ?? 'mobile', ['mobile', 'desktop']);
  const throttling = checkChoice('throttling', flags.throttling ?? 'devtools', ['devtools', 'simulate']);
  return async () => {
    const { measure } = await loadMeasure();
    const { summarize } = await import('./summarize.js');
    const { formatSummary } = await import('./format.js');
    const { lhrs, profiled } = await measure(url, {
      runs, formFactor, throttling, profile: !flags['no-profile'], log: (line) => console.error(line),
    });
    const { summary, representative } = summarize(lhrs, profiled);
    return { summary, report: formatSummary(summary), raw: { 'lighthouse.json': representative } };
  };
}

async function readSummary(dir, label) {
  const file = path.join(dir, checkLabel(label), 'summary.json');
  if (!existsSync(file)) throw new UsageError(`No result named "${label}" in ${dir}`);
  return JSON.parse(await readFile(file, 'utf8'));
}

async function runCompare(args, flags) {
  if (args.length !== 2) throw new UsageError('compare takes two labels');
  const [before, after] = await Promise.all(args.map((label) => readSummary(flags.dir, label)));
  // Results saved before other categories were added have no category.
  const [category, other] = [before, after].map((summary) => summary.category ?? 'performance');
  if (category !== other) throw new UsageError(`"${args[0]}" measured ${category} and "${args[1]}" measured ${other}, so they can't be compared`);
  const { compare, format } = await (BY_DEVICE[category]?.comparing ?? comparingPerformance)();
  console.log(format(compare(before, after), ...args));
}

async function main() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 19)) {
    throw new Error(`Lighthouse needs Node 22.19 or newer; this is ${process.version}`);
  }
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        label: { type: 'string', default: 'baseline' },
        category: { type: 'string', default: 'performance' },
        // No defaults here: they depend on the category.
        runs: { type: 'string' },
        'form-factor': { type: 'string' },
        throttling: { type: 'string' },
        'no-profile': { type: 'boolean' },
        force: { type: 'boolean', default: false },
        dir: { type: 'string', default: defaultResultsDir(process.cwd()) },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (error) {
    throw new UsageError(error.message);
  }
  const { values: flags, positionals: [command, ...args] } = parsed;
  if (flags.help) return console.log(USAGE);
  if (command === 'measure') return runMeasure(args, flags);
  if (command === 'compare') return runCompare(args, flags);
  throw new UsageError(command ? `Unknown command: ${command}` : 'Missing command');
}

main().catch((error) => {
  console.error(error instanceof UsageError ? `${error.message}\n\n${USAGE}` : `Error: ${error.message}`);
  process.exitCode = error instanceof UsageError ? 2 : 1;
});
