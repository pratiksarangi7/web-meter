---
name: performance
description: Find and fix what makes a page of a React app slow. Measures the page with Lighthouse, ties each problem to a file in this codebase, fixes it, and re-measures to check the fix worked. Use when the user asks why a page is slow, wants better Core Web Vitals (LCP, CLS, TBT, INP) or a better Lighthouse score, or asks whether a change made a page faster.
argument-hint: "[url]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" *)
---

# Audit a page's performance

Measure → diagnose → locate in code → fix → verify. The bundled CLI does the measuring and decides whether a change is real. You do the reasoning in between.

Request: $ARGUMENTS

Audit one page at a time. If no URL was given, work it out from the project's scripts and routes, and say which page you chose.

## 1. Serve a production build

Timings from a dev server are meaningless, so measure what users get.

- Read `package.json` and the bundler config to find the build and preview commands. If the user's URL is already being served, find out whether it is a dev server.
- Build with source maps on. Without them the CLI can only name minified functions. If turning them on needs a config change, prefer a command-line flag or environment variable. Otherwise make the change, tell the user, and undo it at the end.
- Start the server in the background. Use a free port if the usual one is taken, and don't stop a server you didn't start.

## 2. Measure the baseline

```bash
node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" measure <url> --label baseline
```

Run it from the project root with a Bash timeout of 600000: it takes about two minutes. Run nothing else meanwhile, including builds and tests, because other work on the machine skews the timings.

It prints a summary and the folder it was saved in, under `~/.web-meter/` so the project stays clean. `lighthouse.json` there is the full Lighthouse result; query it for a specific detail if you need one, but don't read it whole. Add `--form-factor desktop` if the user cares about desktop. If a `baseline` from earlier work exists, choose a new label instead of overwriting it.

Deal with anything under **Warnings** before going on. A dev build or an unexpected redirect means the numbers describe the wrong thing.

## 3. Diagnose

Start from **Points lost**, which shows where the score is going. Then look for causes, not audits: one cause often explains several lines, and one line can have several causes.

- **LCP phases** say which kind of fix can help. Load delay means the browser found the resource late; load duration means it is too big; render delay means something blocked painting it. A fix aimed at a small phase can't do much.
- **In a client-rendered app nothing paints until the JavaScript has downloaded and run.** Main-thread work and bundle size then show up as slow FCP and LCP, even when TBT is 0.
- **Hot functions**: high self time is where the work happens. High total with low self time is the caller, which is often the better place to fix it.
- **Layout shift suspects are Lighthouse's guesses.** The element that moved is certain, the reason isn't. Also look for anything inserted above it after first paint.
- **Insights are leads, and their savings are estimates.** The report lists every one that failed, including under **Also flagged**. Follow the files it names, but don't quote an estimated saving as an expected result: only a re-measurement shows what a fix is worth. Render-blocking estimates are the least reliable for client-rendered apps. If an insight affects only metrics already rated good, it rarely deserves a fix.
- **The longest request chain** shows files the browser discovers late, such as fonts named only in the CSS. Preloading can help, but it competes with everything else downloading at the time.
- **Unused JavaScript** only counts page load. Code behind a click is a candidate for lazy loading, not deletion.

## 4. Locate in code

Find the file and line behind each cause and read it before claiming anything. Search for the class names, `src` or text in the element snippets, and search for imports of heavy packages. Hot functions already come with a file and line. The reference at the end lists what to look for in React code and which common fixes backfire.

If you can't find the code behind a problem, say so. Don't offer a guess as a finding.

## 5. Propose

Show the user a short list, biggest expected gain first. For each: the problem in plain words with its measured number, the `file:line`, the change, and what it could break or make worse. Leave out fixes too small to notice.

Then ask which to apply, unless they already told you to go ahead. If they only asked for a diagnosis, stop here.

## 6. Fix and verify, one at a time

For each fix:

1. Make the smallest change that addresses the cause. Keep behaviour and appearance the same unless the user agreed otherwise.
2. Rebuild, and restart the server if it doesn't pick up new files.
3. Measure under a new label, then compare with the previous step:

```bash
node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" measure <url> --label <fix-name>
node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" compare <previous-label> <fix-name>
```

Fixes that affect different metrics can share a measurement. Fixes that affect the same metric can't, or you won't know which one worked.

Trust the verdict column over your expectations:

- **improved**: keep it, and continue from this label.
- **no change**: the diagnosis was probably wrong. Say so and revert, unless the user wants the change for another reason.
- **regressed**: revert, or explain the trade if another metric gained more.
- **inconclusive**: too noisy to call. Measure both sides again with `--runs 10`. Don't report it as a win.

If compare warns that both measurements loaded the same files, the rebuild didn't reach the server. Fix that and measure again.

## 7. Report

Compare `baseline` with the last label and give the user that table, what changed in which file, and anything you tried that didn't help. Run the project's own tests and linter if it has them. Stop the server you started and undo temporary config changes. If you built with source maps only for this audit, mention that the build output still contains them.

Be plain about limits: this is one page, loaded cold, on an emulated device. It can't measure INP, which needs real interaction, and it doesn't predict field data. Also say next to the table how it was measured: production build, device type, and real throttling. Users often check with Chrome DevTools or PageSpeed Insights and get another score, because both simulate throttling by default, or because they measured the dev server. For a comparable score, measure with `--throttling simulate`.

# Reference: React symptoms, where to look, what backfires

## Slow FCP or LCP

**Large bundle.** Look for static imports of heavy packages (charts, editors, maps, date and utility libraries) in anything reachable from the entry file.
- Used only after a click, or below the fold: `React.lazy(() => import('./X'))` with `<Suspense>`. Move the package import into the lazy file; one remaining static import keeps it in the main bundle.
- Used everywhere but barely: import the one function (`lodash/orderBy`, `echarts/core`), or use the platform (`Intl.DateTimeFormat` for simple date formatting).
- Routes: split per route with the router's lazy support.
- Backfires: lazy-loading what is visible at load, which adds a round trip to LCP. A Suspense fallback with a different height, which adds layout shift. `manualChunks`, which rearranges bytes without removing any.

**Slow render before first paint.** Look at the hot functions: heavy work in a component body, in a module's top level, or in a `useState` initial value.
- Best: do less. Compute only what is shown, use a cheaper algorithm, or precompute at build time or on the server.
- Next: move it after first paint, or into a web worker.
- Backfires: `useMemo` and `React.memo`. They avoid repeat work, so they do nothing for the first render.

**LCP image.**
- Late discovery: remove `loading="lazy"`, add `fetchPriority="high"` (camelCase in React). In a client-rendered app the browser still can't see the image until React runs, so also add `<link rel="preload" as="image" href="…" fetchpriority="high">` to the HTML.
- Too large: resize to the largest displayed size times the pixel ratio, use WebP or AVIF, and provide `srcSet` and `sizes`. A preload for a responsive image needs matching `imagesrcset` and `imagesizes`, or the image downloads twice.
- Next.js: use `next/image` with `priority` (`preload` from version 16) on the LCP image only.
- Backfires: preloading several images, which makes them compete with the one that matters.

**LCP element waits for data.** A `useEffect` fetch starts only after the JavaScript has run. Start it earlier: a router loader, a preload link, or server rendering.

**Everything waits for JavaScript.** If FCP stays slow once the bundle is small, the remaining fix is prerendering or server rendering. That is an architectural change, so recommend it instead of starting it.

## High TBT

Look for hot functions, long lists rendered in full, and context providers that re-render large trees.
- Virtualize long lists. Split or defer work with `startTransition` or `useDeferredValue`.
- Third-party scripts: load them after the page is interactive, or remove them.
- Backfires: `startTransition` around one long synchronous function. React can only pause between components, not inside one.

## Layout shift

- Images and video without `width` and `height`. CSS `width: 100%; height: auto` alongside the attributes keeps them responsive and still reserves the space.
- Content rendered after an effect, timer or fetch that pushes the page down, such as banners, consent bars and loaded lists. Reserve its space, overlay it, or render it from the start.
- Web fonts that swap: preload the font, or tune the fallback with `size-adjust`.
- Skeletons whose size differs from the real content.
