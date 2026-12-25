# Web Meter

A Claude Code plugin that finds what makes a React page slow, hard to use with assistive technology, unsafe and error-prone, or hard for search engines to read, fixes it in your code, and proves the fix worked.

Lighthouse measures well but answers with a long list of generic audits. This plugin splits the remaining work in two:

- **The CLI does the deterministic part.** For performance it runs Lighthouse five times, condenses the results into about a page of text, resolves slow functions to source files, and decides whether a change is real or noise. For accessibility, best practices and SEO it lists what fails on mobile and desktop, and tracks each failure between measurements.
- **Claude Code does the reasoning.** It ties each problem to a file, proposes a fix, applies it, and measures again.

There is no API key and no separate service.

## Install

You need Claude Code, Node 22.19 or newer, and Chrome.

Web Meter is made for Claude Code on your own computer. It starts Chrome, loads your page and reads and edits your project's code, so it can't do its job in an ordinary claude.ai chat. Installing it also downloads the npm packages pinned in `package-lock.json`, mainly Lighthouse.

Inside Claude Code, run:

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
/web-meter:audit http://localhost:4173/            # all four categories
/web-meter:performance http://localhost:4173/      # or one at a time
/web-meter:accessibility http://localhost:4173/
/web-meter:best-practices http://localhost:4173/
/web-meter:seo http://localhost:4173/
```

`audit` measures all four categories, then has four subagents diagnose them in parallel and merges their findings into one list of fixes. That uses more tokens than a single category, so use the others when you know what you are after.

You can also just ask "what's wrong with this page?", "why is my home page slow?", "is this page accessible?", "why are there errors in the console?" or "why doesn't Google show this page?".

Two small apps have deliberate problems to practise on: `examples/slow-react-app` and `examples/inaccessible-react-app` (port 4174).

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

For the other categories, add `--category accessibility`, `--category best-practices` or `--category seo` to `measure`. `compare` works out the category itself.

Run `node src/cli.js --help` for the options. Results go to `~/.web-meter/`, in one folder per project, so your linters never see them.

## How it decides

This section covers the main design choices, for performance first. [workflow.md](workflow.md) explains the whole process step by step.

**Real throttling, not simulated.** Lighthouse normally loads the page at full speed and estimates the slow version. For client-rendered React apps that estimate can be badly off: on the example app it gives FCP a perfect score at 0.8 s, while a page actually throttled to the same speed takes 5.7 s. Real throttling takes longer (about 18 s a run) and gives scores that differ from Chrome DevTools and PageSpeed Insights, which both simulate by default. `--throttling simulate` switches back, and every report says which method it used.

**Insights are leads, not a checklist.** Every Lighthouse insight that fails is reported with the files it points at, and its savings are labelled as estimates. They can be badly off: on one client-rendered app, Lighthouse expected 730 ms from unblocking a stylesheet, and doing it saved 50 ms.

**A separate profiling run.** Lighthouse blames slow JavaScript on a bundle file. One extra run records a CPU profile and maps it through your source maps to a function and line. Profiling slows the page, so that run doesn't count towards the metrics.

**Verdicts from a statistical test.** A change counts as improved or regressed only if it is big enough to matter and an exact rank-sum test finds it unlikely to be noise (p ≤ 0.05). That takes at least four runs on each side. Otherwise the verdict is "no change" or "inconclusive".

**Checks on the measurement itself.** It warns about dev builds, redirects, missing source maps, a server still serving the old build, mismatched settings, and a machine that changed speed between measurements.

**Accessibility is judged by element, not by score.** A check gives its points back only when every element passes, so fixing four of five unnamed buttons earns nothing for that check. The score can also jump without matching progress: adding the first `aria-label` makes several ARIA checks apply, and passing them raises it. `compare` lists each element as fixed, remaining, new or unverified instead. Elements are recognised even if an edit moved them or renamed a class. An element that was hidden or removed also stops failing, so the fixed ones are listed for checking.

**Undecided checks are shown.** When a check can't tell, such as contrast over a gradient, Lighthouse counts it as a pass. The report lists those, and a failure that turns undecided is called unverified, not fixed.

**Best practices come with a source line.** Console errors, deprecated calls and permission requests are traced through your source maps to a file and line, including some that Lighthouse leaves pointing at the bundle. Findings are matched between measurements by message and place, ignoring timestamps and the hashes in file names, so a rebuild doesn't make old errors look new.

**Security headers are kept apart.** They don't affect the score, and on a local server they say what that server sends, not what your host sends. The report says so instead of listing them as failures.

**SEO findings say what is really wrong.** A React app without a `robots.txt` usually answers with its own HTML page, which Lighthouse reports as syntax errors. The report says the file is missing. It also locates each vague link in the page, and warns when a canonical link names another page, which Lighthouse misses if a local build names the live site.

## Limits

One page at a time, loaded cold, without logging in. It can't measure INP, which needs real interaction. Automated accessibility checks find only some problems, so a score of 100 doesn't mean a page is accessible or meets WCAG. Menus and dialogs that start closed, the contents of iframes, and content that appears more than a few seconds after loading aren't measured. Best-practices checks see only errors that happen during loading, and Lighthouse can't see a React `onPaste` handler that blocks pasting, so the skill has Claude search the code for those. SEO checks look at the page after its JavaScript ran, so the skill has Claude read the HTML the server sends as well. They can't tell how a page will rank.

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
src/axe-gatherer.js  Lighthouse's accessibility run, with every undecided element
src/a11y.js        accessibility results → failing elements
src/a11y-compare.js two accessibility summaries → what was fixed
src/a11y-format.js  accessibility text output
src/best-practices.js         best-practices results → failures with source lines, and their comparison
src/best-practices-format.js  best-practices text output
src/seo.js         SEO results → failures, and their comparison
src/seo-format.js  SEO text output
src/category.js    the summary that best practices and SEO share
src/warnings.js    warnings the categories share
src/results-dir.js where results are saved
skills/            instructions Claude follows: one skill per category, and audit for all four
agents/auditor.md  the subagent that audit starts once per category
```

`npm test` runs the unit tests. `claude plugin validate .` checks the plugin files. Raise `version` in `.claude-plugin/plugin.json` with each release, so installed copies update.

## License

MIT
