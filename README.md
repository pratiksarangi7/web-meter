# Web Meter

A Claude Code plugin that finds what makes a React page slow, fixes it in your code, and proves the fix worked.

Lighthouse measures well but answers with a long list of generic audits. This plugin splits the remaining work in two:

- **The CLI does the deterministic part.** It runs Lighthouse five times, condenses the results into about a page of text, resolves slow functions to source files, and decides whether a change is real or noise.
- **Claude Code does the reasoning.** It ties each problem to a file, proposes a fix, applies it, and measures again.

There is no API key and no separate service.

## Install

You need Claude Code, Node 22.19 or newer, and Chrome. Inside Claude Code, run:

```
/plugin install web-meter --marketplace pratiksarangi7/web-meter
```

On Claude Code older than 2.1.275, use two commands:

```
/plugin marketplace add pratiksarangi7/web-meter
/plugin install web-meter@web-meter
```

## Use it

Inside your React project:

```
/web-meter:audit http://localhost:4173/
```

You can also just ask "why is my home page slow?".

`examples/slow-react-app` is a small app with deliberate problems to practise on:

```bash
cd examples/slow-react-app
npm ci && npm run build && npm run preview
```

## Use the CLI directly

```bash
node src/cli.js measure http://localhost:4173/ --label baseline
# change something, rebuild
node src/cli.js measure http://localhost:4173/ --label after
node src/cli.js compare baseline after
```

Run `node src/cli.js --help` for the options. Results go to `~/.web-meter/`, in one folder per project, so your linters never see them.

## How it decides

This section covers the main design choices. [workflow.md](workflow.md) explains the whole process step by step.

**Real throttling, not simulated.** Lighthouse normally loads the page at full speed and estimates the slow version. For client-rendered React apps that estimate can be badly off: on the example app it gives FCP a perfect score at 0.8 s, while a page actually throttled to the same speed takes 5.7 s. Real throttling takes longer (about 18 s a run) and gives scores that differ from Chrome DevTools and PageSpeed Insights, which both simulate by default. `--throttling simulate` switches back, and every report says which method it used.

**Insights are leads, not a checklist.** Every Lighthouse insight that fails is reported with the files it points at, and its savings are labelled as estimates. They can be badly off: on one client-rendered app, Lighthouse expected 730 ms from unblocking a stylesheet, and doing it saved 50 ms.

**A separate profiling run.** Lighthouse blames slow JavaScript on a bundle file. One extra run records a CPU profile and maps it through your source maps to a function and line. Profiling slows the page, so that run doesn't count towards the metrics.

**Verdicts from a statistical test.** A change counts as improved or regressed only if it is big enough to matter and an exact rank-sum test finds it unlikely to be noise (p ≤ 0.05). That takes at least four runs on each side. Otherwise the verdict is "no change" or "inconclusive".

**Checks on the measurement itself.** It warns about dev builds, redirects, missing source maps, a server still serving the old build, mismatched settings, and a machine that changed speed between measurements.

## Limits

One page at a time, loaded cold, without logging in. It can't measure INP, which needs real interaction.

## Development

To work on the plugin, load it straight from a clone:

```bash
npm ci
claude --plugin-dir /path/to/web-meter
```

```
src/measure.js     runs Lighthouse and Chrome
src/summarize.js   Lighthouse results → summary
src/insights.js    failing Lighthouse insights → evidence
src/hotspots.js    CPU profile → source functions
src/compare.js     two summaries → verdicts
src/format.js      text output
src/results-dir.js where results are saved
skills/audit/      instructions Claude follows
```

`npm test` runs the unit tests. `claude plugin validate .` checks the plugin files. Raise `version` in `.claude-plugin/plugin.json` with each release, so installed copies update.

## License

MIT
