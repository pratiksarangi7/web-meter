---
name: best-practices
description: Find and fix what Lighthouse's Best Practices category reports on a page of a React app, such as console errors, deprecated APIs, insecure requests, third-party cookies, permission prompts on load, distorted or blurry images and missing security headers. Ties each finding to a file in this codebase, fixes it, and checks again to prove it is gone. Use when the user asks for a best-practices audit, wants a better Lighthouse best-practices score, or asks about console errors, mixed content, CSP, HSTS or deprecation warnings.
argument-hint: "[url]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" *)
---

# Audit a page's best practices

Measure → find the cause → fix → verify → review what tools can't see. The bundled CLI finds failures, maps them to source lines and tracks each one between measurements. You do the reasoning in between.

Request: $ARGUMENTS

Audit one page at a time. If no URL was given, work it out from the project's scripts and routes, and say which page you chose.

## 1. Serve the page

Use a production build with source maps on, so console errors and deprecated calls point at a file and line. If source maps are off, turn them on with a build flag for this audit; don't change the project's config without asking. Use the server that is already running if it serves such a build. Otherwise start one in the background on a free port. Don't stop a server you didn't start.

React's own development warnings, such as missing keys and invalid props, don't appear in a production build. To see them, measure the dev server as well, under its own label. Don't compare the two: paths and errors differ.

Start the backend too if the page needs one. Otherwise its failed requests fill the console with errors that aren't real.

## 2. Measure the baseline

```bash
node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" measure <url> --category best-practices --label bp-baseline
```

Run it from the project root. It takes well under a minute and checks both mobile and desktop. If `bp-baseline` exists from earlier work, choose a new label. It prints a report and the folder it was saved in, under `~/.web-meter/`. `summary.json` there lists every finding, including any the report cut short.

Deal with anything under **Warnings** before going on. An unexpected redirect means you audited the wrong page.

## 3. Find the cause

Read the file and line in each finding before claiming anything. The line is where the problem surfaced, which may not be where it started: an error thrown in a component often comes from the data passed to it.

- **One cause can fail several checks.** A failed request can log an error and break an image. Fix the cause once.
- **Points lost** says what moves the score, not what matters most. An uncaught exception costs far fewer points than a deprecated API and is usually worse for users.
- **A position inside `node_modules`** means a package. Look for a newer version or an option first. Check the changelog before proposing a major upgrade.
- **Third-party scripts** can't be edited. Say which one it is and who added it, and offer to remove it, replace it or load it later.
- **Security headers** need the hosting setup: look for `vercel.json`, `netlify.toml`, `_headers`, `next.config.*`, nginx config or server middleware. On a local server, the report shows what that server sends. If the user gives you the deployed URL, measure it under its own label, and don't compare it with local results.

If you can't find the cause, say so. Don't offer a guess as a finding.

## 4. Propose

Show the user a short list, worst for users first. For each: what goes wrong, the `file:line`, the change and its risk.

Ask separately about anything that can break the site or needs their judgment: security headers, major upgrades, removing a third party, and changing when a permission is requested.

Then ask which to apply, unless they already told you to go ahead. If they only asked for a diagnosis, stop here.

## 5. Fix and verify

Fix the cause, and keep behaviour the same unless the user agreed otherwise. The reference at the end lists the right fix for each check, and the wrong ones.

Never make a check pass by hiding the problem: no empty `catch`, no overriding `console.error`, no removing a log that reports a real failure.

Findings are tracked one by one, so several fixes can share a measurement. Rebuild first, and restart the server if it doesn't pick up new files.

```bash
node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" measure <url> --category best-practices --label <name>
node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" compare bp-baseline <name>
```

- **fixed**: no longer reported. An error that depends on timing or on a flaky request can also just not have happened, so make sure your edit explains why it is gone. If it doesn't, measure again.
- **remaining**: still failing. The details may have changed, so read it again. When the same message appears in several places in a file, check in the code which one is left: they are matched by the nearest line.
- **new**: caused or uncovered by your edits. An error that stopped the page from rendering can hide others behind it. Resolve it or revert.
- **unverified**: the check didn't run. Don't report it as fixed.

An image that is too small on both devices is listed once for each, because each needs a different size. That check covers only images near the top of the page, and only the largest use of each file, so fixing one can bring up another.

If compare warns that nothing changed, the server is probably serving the old build.

## 6. Review what tools can't see

Search the source of this page's components, and report what you find even if the score is 100:

- **Blocked pasting:** `onPaste` with `preventDefault`. Lighthouse can't detect this in React, so its check passes anyway. It is worst on password and one-time-code fields.
- **Unsafe HTML:** `dangerouslySetInnerHTML` with anything a user or API can influence, and links whose `href` could be a `javascript:` URL.
- **Secrets in the bundle:** private keys or tokens in client code, including variables with a `VITE_`, `NEXT_PUBLIC_` or `REACT_APP_` prefix, which are all public. Don't print their values.
- **Errors after loading:** event handlers and requests with no error handling, and no error boundary around the page.
- **Hard-coded `http://` URLs** in code that only runs later.

Say these come from reading the code, not from a measurement. Propose fixes as in step 4.

## 7. Report

Compare `bp-baseline` with the last label. Give the user the table and scores, what changed in which file, what remains, and what you found by reading the code. Run the project's own tests and linter if it has them. Stop the server you started.

Be plain about limits. This was one page as it first loads, so errors on other routes or after a click weren't seen. A score of 100 doesn't mean the page is secure, so never say it does.

# Reference: checks, React fixes, what backfires

## Errors and deprecations

**`errors-in-console`.**
- *Failed to load resource*: the URL is the file that failed. For `/favicon.ico`, add an icon and a `<link rel="icon">`. For an API call, fix the URL or the server.
- *Minified React error #n*: look the number up at `https://react.dev/errors/n`, or run the dev server for the full message.
- *Hydration errors* (418, 423, 425): the server and browser rendered different output, usually from `Date`, `Math.random()`, `window` or locale formatting. Move that into `useEffect`, or use `useSyncExternalStore` with a server snapshot.
- Backfires: `suppressHydrationWarning` on anything but one unavoidable text difference, such as a timestamp.

**`deprecations`.** The message names the API. If the line is in a package, upgrade it. For synchronous `XMLHttpRequest`, use `fetch`. For `unload` handlers, use `pagehide`.

**`inspector-issues`.** The kind of issue and the URL behind it. A Content security policy issue means the site's own policy blocked something: allow that source precisely, not with `*` or `unsafe-inline`.

**`valid-source-maps`.** Public source maps show your source code to anyone. Ask before turning them on in production; uploading them to an error tracker only (`sourcemap: 'hidden'` in Vite) is the usual middle way, and this check still fails then if one of your scripts is over 500 KB.

## Trust and safety

**`is-on-https`, `redirects-http`.** Change `http://` URLs to `https://` after checking that the host supports it. The redirect is set on the host.

**`geolocation-on-start`, `notification-on-start`.** Move the request out of `useEffect` and into a click handler, next to a line saying what it is for. Browsers may block a site for good once a user refuses.

**`third-party-cookies`.** Name the embed or script that sets the cookie. Look for a cookieless option (`youtube-nocookie.com`), or load the embed on click.

**Security headers.** Propose these one at a time, and only with the user's agreement. Lighthouse goes on listing a report-only policy or a short `max-age`, which is expected during a careful rollout:
- `Strict-Transport-Security`: start with a short `max-age`. Browsers remember it, so a mistake can't be taken back quickly. `includeSubDomains` and `preload` affect every subdomain.
- `Content-Security-Policy`: start with `Content-Security-Policy-Report-Only`, and enforce it once nothing legitimate is reported. A strict policy needs nonces or hashes for inline scripts.
- `frame-ancestors 'self'` or `X-Frame-Options: SAMEORIGIN`: breaks the site if someone is meant to embed it.
- `Cross-Origin-Opener-Policy: same-origin`: can break sign-in and payment popups. `same-origin-allow-popups` is safer there.
- Trusted Types: many libraries don't support it. Report only at first.

## Images

**`image-aspect-ratio`.** The `width` and `height` shown don't match the file. Correct them, or use `object-fit: cover` when cropping is fine. Keep both attributes, which prevent layout shift.
- Backfires: any `object-fit` other than `fill` makes Lighthouse skip the image in both image checks, so a blurry image looks fixed too. Compare the file's dimensions with the displayed size times the screen's pixel ratio yourself, and serve a larger file if it is too small.

**`image-size-responsive`.** The file is too small for the screen. Serve a larger one through `srcSet` and `sizes`, or use SVG for icons and logos.
- Lighthouse also skips images whose `srcSet` uses `2x`-style descriptors, so check those files by hand.
- Backfires: one huge file for everyone, which slows phones down. Enlarging a small file, which stays blurry.

## Page setup

**`doctype`, `charset`.** `<!doctype html>` on the first line, and `<meta charset="utf-8">` as the first thing in `<head>`. Both go in `index.html`; Next.js adds them itself.

**`baseline`.** Lists features that don't work in every current browser. It isn't a failure. Check that the page still works without them.
