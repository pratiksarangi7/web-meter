#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { defaultResultsDir } from './results-dir.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const USAGE = `Usage:
  cli.js measure <url> [options]     Run Lighthouse several times and summarize
  cli.js compare <before> <after>    Judge whether a change made a real difference

Options for measure:
  --label <name>          Name to save the result under (default: baseline)
  --runs <n>              Measured runs, 1 to 10 (default: 5)
  --form-factor <device>  mobile or desktop (default: mobile)
  --throttling <method>   devtools (real, default) or simulate (faster, as in
                          PageSpeed Insights, but unreliable for client-rendered apps)
  --no-profile            Skip the extra CPU-profiling run
  --force                 Replace an existing result with the same label

Options for both:
  --dir <path>            Where results live
                          (default: ~/.web-meter/<project>)`;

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
    return (await import('./measure.js')).measure;
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    throw new Error(`Lighthouse isn't installed. Run: npm ci --prefix "${ROOT}"`);
  }
}

async function runMeasure(args, flags) {
  if (args.length !== 1) throw new UsageError('measure takes exactly one URL');
  const url = checkUrl(args[0]);
  const runs = Number(flags.runs);
  if (!Number.isInteger(runs) || runs < 1 || runs > 10) throw new UsageError('--runs must be a whole number from 1 to 10');
  const formFactor = checkChoice('form-factor', flags['form-factor'], ['mobile', 'desktop']);
  const throttling = checkChoice('throttling', flags.throttling, ['devtools', 'simulate']);
  const out = path.join(flags.dir, checkLabel(flags.label));
  if (existsSync(path.join(out, 'summary.json')) && !flags.force) {
    throw new UsageError(`"${flags.label}" already exists in ${flags.dir}. Pick another --label, or pass --force to replace it.`);
  }

  const measure = await loadMeasure();
  const { summarize } = await import('./summarize.js');
  const { formatSummary } = await import('./format.js');
  const { lhrs, profiled } = await measure(url, {
    runs, formFactor, throttling, profile: !flags['no-profile'], log: (line) => console.error(line),
  });
  const { summary, representative } = summarize(lhrs, profiled);
  const report = formatSummary(summary);

  await mkdir(out, { recursive: true });
  await writeFile(path.join(flags.dir, '.gitignore'), '*\n');
  await writeFile(path.join(out, 'summary.json'), JSON.stringify(summary, null, 2));
  await writeFile(path.join(out, 'lighthouse.json'), JSON.stringify(representative));
  await writeFile(path.join(out, 'summary.md'), `${report}\n`);
  console.log(`${report}\n\nSaved to ${out}/`);
}

async function readSummary(dir, label) {
  const file = path.join(dir, checkLabel(label), 'summary.json');
  if (!existsSync(file)) throw new UsageError(`No result named "${label}" in ${dir}`);
  return JSON.parse(await readFile(file, 'utf8'));
}

async function runCompare(args, flags) {
  if (args.length !== 2) throw new UsageError('compare takes two labels');
  const { compare } = await import('./compare.js');
  const { formatComparison } = await import('./format.js');
  const [before, after] = await Promise.all(args.map((label) => readSummary(flags.dir, label)));
  console.log(formatComparison(compare(before, after), ...args));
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
        runs: { type: 'string', default: '5' },
        'form-factor': { type: 'string', default: 'mobile' },
        throttling: { type: 'string', default: 'devtools' },
        'no-profile': { type: 'boolean', default: false },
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
