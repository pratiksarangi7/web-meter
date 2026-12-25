---
name: audit
description: Full audit of a page of a React app across performance, accessibility, best practices and SEO. Measures the page with Lighthouse, has four subagents diagnose the categories in parallel, and merges their findings into one list of fixes. Use when the user asks for a full or general audit, a Lighthouse audit or report, or what is wrong with a page overall. For a single category, use the performance, accessibility, best-practices or seo skill instead.
argument-hint: "[url]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" *) Read(~/.web-meter/**) Agent(web-meter:auditor) Skill(web-meter:performance) Skill(web-meter:accessibility) Skill(web-meter:best-practices) Skill(web-meter:seo)
---

# Audit a page in all four categories

Serve → measure → diagnose in parallel → merge → fix → verify. You serve, measure and fix. Four subagents do the diagnosis in between.

Request: $ARGUMENTS

Audit one page at a time. If no URL was given, work it out from the project's scripts and routes, and say which page you chose. If the user asked for only one category, use that category's skill instead.

## 1. Serve a production build

One server is used for all four categories, so it has to suit the strictest: a production build with source maps on.

- Read `package.json` and the bundler config to find the build and preview commands. If the user's URL is already being served, find out whether it is a dev server.
- Turn source maps on with a command-line flag or environment variable if you can. If it needs a config change, make it, tell the user, and undo it at the end.
- Start the server in the background, on a free port if the usual one is taken. Don't stop a server you didn't start.
- Start the backend too if the page needs one. Otherwise its failed requests show up as console errors that aren't real.

## 2. Measure

Measure before starting any subagent. Performance is timed, and other work on the machine skews it, so it runs first and alone. Run it from the project root with a Bash timeout of 600000; it takes about two minutes:

```bash
node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" measure <url> --label baseline
```

When it has finished, run the other three. They aren't timed, so they can run at the same time, as separate Bash calls in one message:

```bash
node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" measure <url> --category accessibility --label a11y-baseline
node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" measure <url> --category best-practices --label bp-baseline
node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" measure <url> --category seo --label seo-baseline
```

If a label exists from earlier work, choose a new one instead of overwriting it. Each command prints a report and the folder it was saved in.

Deal with anything under **Warnings** that means the wrong thing was measured, such as a dev build or an unexpected redirect, and measure again before going on. If one category can't be measured, say so and continue with the rest.

## 3. Diagnose in parallel

Start four `web-meter:auditor` subagents in a single message, so they run at the same time: one each for `performance`, `accessibility`, `best-practices` and `seo`. Give each one:

- its category
- the URL, and that the server is running
- the absolute path of the project root
- the absolute path of its `summary.md`
- anything the user said that affects it

Don't diagnose the categories yourself meanwhile, and wait for all four. Leave the server running, because the SEO auditor reads the HTML it sends. If one fails, start it again once. If it fails again, do that category yourself with its skill.

## 4. Merge and propose

The auditors can't see each other's findings, so combine them:

- **One cause, one entry.** An image without `alt` is reported under accessibility and SEO, and a failed request can appear under best practices and performance. List it once and name every category it helps.
- **Look for conflicts.** A fix for one category can hurt another, such as a larger image for sharpness that slows LCP. Say so and recommend one.
- **Check the code** behind any finding that looks doubtful or that you rank near the top. Drop what doesn't hold up.

Show the user the four scores, then one list, worst for users first. For each: the problem in plain words with its measured number, the categories, the `file:line`, the change, and what it could break. Put decisions only the user can make in a separate list. Say which findings came from reading the code, and which problems nobody could locate.

Then ask which to apply, unless they already told you to go ahead. If they only asked for a diagnosis, go to step 6.

## 5. Fix and verify

Make the fixes yourself, not through subagents: they touch the same files. Before the first fix in a category, load its skill (`web-meter:performance` and so on) and follow its rules for fixing, verifying and reading the verdicts. Use the labels from step 2 as the baselines.

- Do accessibility, best practices and SEO first. Their findings are tracked one by one, so all those fixes can share one rebuild and one measurement per category.
- Then measure performance again under a new label and use that as its baseline, because those fixes may have changed it. Apply performance fixes one at a time, as its skill says.
- Never run anything else while performance is being measured.

After the last fix, measure all four again as in step 2, under new labels, so that a late performance fix that broke something else shows up.

## 6. Report

If you changed anything, compare each step 2 label with its last one. Give the user the four comparisons, what changed in which file, what remains, and anything you tried that didn't help. Run the project's own tests and linter if it has them. Stop the server you started and undo temporary config changes. If you built with source maps only for this audit, mention that the build output still contains them.

Be plain about limits. This was one page, loaded cold, on emulated devices. Performance used real throttling, so its score differs from Chrome DevTools and PageSpeed Insights, and it can't measure INP. A score of 100 doesn't mean a page is accessible, secure or going to rank.
