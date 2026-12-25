# How web-meter works

The design rule: **code does everything that has a right answer, and Claude does everything that needs judgment.** Measuring, averaging and deciding whether a change is real happen in a Node CLI. Reading the project's code and choosing a fix happen in Claude, guided by a Markdown file.

```
/web-meter:performance <url>
      │
  SKILL.md ──► Claude ──► cli.js measure ──► summary (about a page of text)
                 │                              │
                 ◄──────────────────────────────┘
                 │  finds the cause in the code, edits, rebuilds
                 └──► cli.js measure ──► cli.js compare ──► verdict
```

## Step 1: Claude loads the skill

`/web-meter:performance` puts `skills/performance/SKILL.md` into Claude's context. It holds the workflow and a list of React fixes, including ones that backfire. Its `allowed-tools` line lets Claude run the CLI without asking each time. There is no server or API key.

## Step 2: Claude serves a production build

Claude finds the build command, turns on source maps and starts a preview server. Dev servers give misleading numbers: on one real app, the dev server sent 13.9 MB where the production build sent 0.23 MB, and scored 90 instead of 100 under the same settings.

## Step 3: The CLI measures

Code: `src/measure.js`

1. It requests the page once, to fail early if the server is down and to warm it up.
2. It runs Lighthouse 5 times, one after another. Each run gets a new headless Chrome, so no cache carries over. A run that fails is retried once.
3. The network and CPU are really slowed (`devtools` throttling). Lighthouse's default only estimates this, and the estimate can be badly off for pages rendered in the browser.
4. One extra run records a CPU profile. Profiling slows the page, so this run never counts towards the metrics.

## Step 4: Five results become one summary

Code: `src/summarize.js`, `src/insights.js`, `src/format.js`

- **Metrics:** the median and range of each. One slow run can't distort a median.
- **Points lost:** `weight × (1 − metric score)`. TBT is worth 30 points, LCP and CLS 25 each, and FCP and SI 10 each. This shows where to look first.
- **Evidence:** details come from the single run closest to the medians, so they match the reported numbers.
- **Insights:** each failing Lighthouse insight is listed with the files or elements it points at. Savings are labelled as estimates.
- **Warnings:** dev build, redirect, uncompressed files, missing source maps or too few runs.

## Step 5: Slow code gets a file and line

Code: `src/hotspots.js`, `src/sources.js`

Lighthouse only says "this bundle is slow". The profiler regularly samples which function is running, so for each sample the CLI:

1. Adds the time to the running function (**self time**) and to that function and each of its callers (**total time**).
2. Converts the bundle position to a source file with the source map.
3. Separates the app's own code from npm packages.

In the practice app (`examples/slow-react-app`), this points to `scoreProduct` at `src/lib/score.js:1`, with about 2.2 s of self time.

## Step 6: Claude finds the cause

Claude reads the summary and searches the code for the elements, packages and functions it names. An example from a real app:

- **Summary:** 74% of LCP was render delay, and there was a lot of unused JavaScript, including the validation library `zod`.
- **Code:** the entry file imported every page up front, and a form on the home page pulled in `zod`.
- **Fix:** load the other pages and the form on demand.
- **Result:** first paint went from 2,154 to 1,866 ms.

Claude proposes fixes with the file, the expected gain and the risks, and waits for approval unless it was already told to go ahead.

## Step 7: Each fix is measured and judged

Code: `src/compare.js`, `src/stats.js`

Claude applies one fix, rebuilds, measures under a new label and compares. Two checks decide the verdict:

1. **Is it big enough to matter?** For timings and CLS, at least 3% and at least a fixed minimum: 100 ms for FCP, LCP and SI, 50 ms for TBT, 0.01 for CLS. For the score, at least 2 points.
2. **Is it unlikely to be noise?** An exact two-sided rank-sum test must give p ≤ 0.05.

| Big enough? | Unlikely to be noise? | Verdict |
| :- | :- | :- |
| No | Either | no change |
| Yes | No | inconclusive |
| Yes | Yes | improved or regressed |

The test asks how often random shuffling would separate the two groups at least this clearly. It assumes nothing about the shape of the noise, which suits a handful of page loads. The number of runs limits how small p can get:

| Runs on each side | Smallest possible p | Can confirm a change? |
| -: | -: | :- |
| 3 | 0.10 | No |
| 4 | 0.029 | Yes |
| 5 (default) | 0.008 | Yes |

Both checks matter. On a real app, Lighthouse estimated that unblocking a stylesheet would save 730 ms. Trying it saved 50 ms with p = 0.008: a real gain, but too small to count, so the verdict was "no change".

`compare` also warns if the page or settings differ, if the machine's speed changed, or if both measurements loaded identical files, which usually means the rebuild never reached the server.

## Step 8: Results are saved

Code: `src/cli.js`, `src/results-dir.js`

Each label gets a folder under `~/.web-meter/<project>-<id>/`. That is outside the project, so linters never see it, and it is the same from any folder inside the repository.

| File | Used for |
| :- | :- |
| `summary.md` | The report Claude reads |
| `summary.json` | The data `compare` uses, including every run's values |
| `lighthouse.json` | The full result of the representative run, for looking up details. The other categories save one per device instead: `lighthouse-mobile.json` and `lighthouse-desktop.json` |

## How accessibility differs

Code: `src/axe-gatherer.js`, `src/a11y.js`, `src/a11y-compare.js`, `src/a11y-format.js`, `skills/accessibility/SKILL.md`

`/web-meter:accessibility` follows the same loop, but the measurement is a different kind of thing. Performance is a noisy number. Accessibility is a list of elements that pass or fail.

- **One run per device, no throttling.** The checks look at the finished page, so there is no noise to average. Mobile and desktop are both checked because a layout can show different elements on each. A dev server is fine.
- **Elements, not scores.** Each check is all or nothing, so partial progress on it earns nothing. The score can also jump for other reasons. In the practice app (`examples/inaccessible-react-app`), naming three of the four icon buttons takes mobile from 29 to 53 while the button check still fails, because the first `aria-label` makes five ARIA checks apply and they pass.
- **Undecided checks are reported.** The engine under Lighthouse, axe, says when it can't tell. Lighthouse drops that and passes the check. It also asks axe for only the first such element, so the CLI adjusts that call to get them all.

`compare` pairs up the failing elements of each check on each device. An edit can move an element or rename its class, so it tries several ways to recognise one, most certain first: position in the page with its HTML tag and text, then selector with tag and text, then tag and text, then position alone. What is left over decides the verdict:

| Failing before? | Failing after? | Verdict |
| :- | :- | :- |
| Yes | No | fixed |
| Yes | Yes | remaining |
| No | Yes | new |
| Yes | The check couldn't decide, or didn't run | unverified |

Elements that were undecided before are followed too, so a failure that was undecided earlier isn't blamed on the edit. "Fixed" means no longer reported: hiding or deleting an element has the same effect, so the report lists those elements and Claude checks that they still render.

It warns when nothing changed, when the two pages differ, and when a check no longer finds anything to test, because a page that crashed has no failing buttons either.

Automated checks find only part of the problems, so the skill also has Claude read the components for what they miss, such as a `div` with a click handler that the keyboard can't reach.

## How best practices differ

Code: `src/best-practices.js`, `src/best-practices-format.js`, `skills/best-practices/SKILL.md`

`/web-meter:best-practices` also runs once per device and lists what fails, and `compare` uses the same code and verdicts as accessibility. The differences come from what is being listed:

- **Failures are not all elements.** One check lists images, another console errors, another cookies, and the doctype check lists nothing. The CLI turns each into the same shape: what is wrong, and a source line, URL or element.
- **Positions go through the source maps.** Lighthouse does this for most checks, but not for `console.error` calls, so the CLI looks those up itself.
- **Messages change between loads.** A timestamp in an error, or a new hash in a bundle's name, would make an old problem look new. Those parts are ignored when matching, but only for findings that have no exact match. Within one result, findings are merged only if nothing but a timestamp or a stack position differs, so two similar problems are both listed. An error logged many times is listed once, with a count.
- **Some findings belong to the server.** Security headers have their own section, and a warning says when they came from a local server.

Lighthouse tests for blocked pasting with an event that doesn't bubble. React listens at the root of the page, so it never sees that event, and the check passes. The skill has Claude search for `onPaste` instead.

## How SEO differs

Code: `src/seo.js`, `src/seo-format.js`, `skills/seo/SKILL.md`

`/web-meter:seo` works like best practices: one run per device, a list of failures, and the same comparison code. It adds what Lighthouse's results leave out:

- **A missing `robots.txt` looks like a broken one.** Single-page apps are often served with a fallback that answers every unknown path with `index.html`. Lighthouse then reports the HTML as syntax errors. The CLI recognises this and lists one finding.
- **Vague links have no location.** Lighthouse gives only their text and target, so the CLI finds them among the page's links.
- **A canonical link can name the wrong page and pass.** Lighthouse notices one that points to the home page only if it has the same origin, and a local build usually names the live site. The CLI compares the two and warns, also when a deployed page names a local address.
- **A page can pass and still be blocked.** The check fails only if every crawler is blocked, and it reads only the first robots tag. The CLI warns about the others, in comparisons too.
- **Page-wide checks have one finding.** If the canonical link fails for a different reason after an edit, it is remaining, not fixed and new.

Being blocked from indexing costs at least 31 points, far more than any other check. It can also be deliberate, so the skill has Claude ask before allowing indexing.

Lighthouse sees the page after its JavaScript ran. Many crawlers and most link previews don't run it, so the skill has Claude fetch the HTML the server sends and look for the title, description and text there.

## How a full audit works

Code: `skills/audit/SKILL.md`, `agents/auditor.md`

`/web-meter:audit` covers all four categories. Only the diagnosis runs in parallel:

1. **Measure, performance first and alone.** Its timings are skewed by anything else running on the machine, including other audits and subagents. The other three aren't timed, so they run together afterwards.
2. **Diagnose in parallel.** Four `auditor` subagents each get one saved report, load that category's skill, and find the causes in the code. They have no editing tools and are told not to measure or change anything.
3. **Merge.** The main Claude combines findings with the same cause, looks for fixes that conflict, and proposes one list.
4. **Fix in one place.** The main Claude applies the fixes, because they often touch the same files. Performance is measured again before its own fixes start, and all four categories are measured at the end.

## Where it can be wrong

- **Claude's diagnosis can be wrong.** The re-measurement is there to catch that.
- **It is a lab test:** one page, loaded cold, on an emulated device. Real users will vary, and it can't measure INP, which needs real interaction.
- **Next.js and webpack** haven't been tried on a real app.

## Reading the code

Start with `src/cli.js`, which connects everything, then follow `measure.js` → `summarize.js` → `compare.js`. For accessibility, follow `measure.js` → `a11y.js` → `a11y-compare.js`. For best practices, `measure.js` → `best-practices.js`. For SEO, `measure.js` → `seo.js`. Read the `SKILL.md` files last to see how Claude is told to use it all. The tests in `test/` are short and show the expected behaviour of each part.
