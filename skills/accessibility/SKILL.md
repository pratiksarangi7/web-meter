---
name: accessibility
description: Find and fix accessibility problems on a page of a React app. Checks the page with Lighthouse on mobile and desktop, ties each failing element to a file in this codebase, fixes it, and checks again to prove it is gone. Use when the user asks for an accessibility or a11y audit, wants a better Lighthouse accessibility score, or mentions screen readers, alt text, labels, ARIA, colour contrast or keyboard access.
argument-hint: "[url]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" *)
---

# Audit a page's accessibility

Measure → group by cause → locate in code → fix → verify → review what tools can't see. The bundled CLI finds failing elements and tracks each one between measurements. You do the reasoning in between.

Request: $ARGUMENTS

Audit one page at a time. If no URL was given, work it out from the project's scripts and routes, and say which page you chose.

## 1. Serve the page

A dev server is fine: these checks look at the finished page, not at timings, and edits show up without a rebuild. Use the server that is already running if there is one. Otherwise start one in the background on a free port. Don't stop a server you didn't start.

Use a production build if the report warns about the dev server's overlay, or if the user wants the score their deployed site would get.

## 2. Measure the baseline

```bash
node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" measure <url> --category accessibility --label a11y-baseline
```

Run it from the project root. It takes well under a minute and checks both mobile and desktop, because a layout can show different elements on each. If `a11y-baseline` exists from earlier work, choose a new label.

It prints a report and the folder it was saved in, under `~/.web-meter/`. `summary.json` there lists every element, including any the report cut short.

Deal with anything under **Warnings** before going on. An unexpected redirect means you audited the wrong page. Iframes aren't checked; if one shows the project's own content, measure its URL separately.

## 3. Group by cause

Think in components, not elements. Twenty unnamed buttons are usually one `IconButton`, and most contrast failures come from one or two colour tokens. Identical elements are already grouped in the report; look for one cause behind several groups too.

- **Points lost** says what moves the score, not what matters most to people. An unlabelled checkout field outranks a skipped heading level.
- **A check gives back its points only when every element passes.** Judge progress by elements fixed, not by the score. The score also moves when an edit makes other checks apply, as the first `aria-label` on a page does.
- **Failures that do not affect the score** can still be real problems. Judge each one.
- **Could not be decided** is usually text over an image or gradient. Work out the contrast at the worst point behind the text. Don't skip these: Lighthouse doesn't count them, so nobody else will notice.

## 4. Locate in code

Find the file and line behind each cause and read it before claiming anything. Search for the class names, text, `href` or `name` in the snippets, then follow the element up to the shared component or token that produces it. `<html>` and `<meta>` come from `index.html`, or from the root layout in Next.js.

If the element comes from a package, look for a prop that fixes it before thinking of overrides. If you can't find the code, say so. Don't offer a guess as a finding.

## 5. Propose

Show the user a short list, biggest effect on people first. For each: who is blocked and how, the number of elements, the `file:line`, and the change.

Ask separately about anything that needs their judgment:

- **Colours.** Give the current and proposed values with their contrast ratios. Change the lightness and keep the hue, and check every other place the token is used.
- **Wording you can't derive from the code**, such as alt text for a photo whose purpose is unclear. Suggest text, but don't invent facts.

Then ask which to apply, unless they already told you to go ahead. If they only asked for a diagnosis, stop here.

## 6. Fix and verify

Fix the shared component, not each use of it. Keep appearance and behaviour the same unless the user agreed otherwise. The reference at the end lists the right fix for each check, and the wrong ones.

Never make a check pass by hiding the problem: no `aria-hidden` on content people need, no `alt=""` on an image that carries meaning, no label that only repeats "button" or "image".

Results are tracked per element, so several fixes can share one measurement. If you are serving a production build, rebuild first, and restart the server if it doesn't pick up new files.

```bash
node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" measure <url> --category accessibility --label <name>
node "${CLAUDE_PLUGIN_ROOT}/src/cli.js" compare a11y-baseline <name>
```

- **fixed**: no longer reported. Hidden and deleted elements count too, so go through the list and make sure each one still renders.
- **remaining**: still failing. The reason may have changed, so read it again.
- **new**: caused or uncovered by your edits. Resolve it or revert. If it is listed as undecided before, it may be an old problem that can now be measured; it still needs fixing.
- **unverified**: the check can no longer tell, or didn't run. Check it yourself. Don't report it as fixed.

If compare warns that nothing changed, the server is probably serving old code. If it says a check no longer finds anything to test, make sure the page still renders those elements.

## 7. Review what tools can't see

Read the source of the components on this page for the problems automated checks miss, and report them even if the score is 100:

- **Keyboard:** can everything clickable be reached with Tab and used with Enter or Space? Search for `onClick` on a `div`, `span` or `li`.
- **Visible focus:** search for `outline: none` or `outline: 0` with nothing in its place.
- **Dialogs and menus:** does focus move in on opening, stay in while a dialog is open, close on Escape, and return to the trigger?
- **State:** do toggles and expandable parts expose `aria-pressed`, `aria-expanded` or `aria-current`? Is anything shown by colour alone?
- **Updates:** are errors and results that appear later announced, through `role="alert"`, `role="status"` or `aria-describedby`?
- **Names in context:** do several links all say "Read more"? Does the alt text describe what the image is there for?

Say these come from reading the code, not from a measurement. Propose fixes as in step 5. If browser tools are available, tab through the page to confirm.

## 8. Report

Compare `a11y-baseline` with the last label. Give the user the table and scores, what changed in which file, what remains, and what you found by reading the code. Run the project's own tests and linter if it has them: tests that query by role or label may need updating. Stop the server you started.

Be plain about limits. A score of 100 doesn't mean the page is accessible or meets WCAG, so never say it does. This was one page as it first loads, so menus, dialogs, iframes and pages behind a login weren't measured. Suggest trying it with a keyboard and a screen reader.

# Reference: checks, React fixes, what backfires

Prefer native HTML to ARIA: `<button>`, `<a href>`, `<label>`, `<main>`, `<nav>` and `<dialog>` bring their name, role, focus and keyboard behaviour with them. ARIA changes only what is announced.

## Names and labels

**`button-name`, `link-name`.** Usually icon-only controls. Add `aria-label`, or visually hidden text, and `aria-hidden="true"` on the icon. Make the name a required prop of a shared icon button, so the next use can't forget it.
- Name the action and its object: "Like Snake plant", not "heart icon".
- Backfires: `title` alone, which touch and keyboard users never see. An `aria-label` that leaves out the visible text, which breaks voice control.

**`image-alt`.** Say what the image tells the reader. Use `alt=""` when it is decorative or the text beside it says the same. For an image inside a link, the alt text names the destination.
- Backfires: file names, and "image of …".

**`label`, `select-name`.** `<label htmlFor={id}>` with a matching `id` (`htmlFor`, not `for`). In a reusable field, get the id from `useId()`. Wrapping the input in the label works too.
- Backfires: a placeholder as the only label, because it disappears while typing. A fixed `id` in a component used twice.

## Contrast

**`color-contrast`.** 4.5:1 for normal text; 3:1 from 24px, or from 18.66px bold. The report gives the measured ratio and both colours.
- Change the token, then look for other pairs that use it, including dark mode and hover.
- Text with `opacity` fails on the blended colour. Set a solid colour instead.
- Text over images: add a solid or dark overlay behind it.

**`link-in-text-block`.** Links inside text need more than a colour difference: underline them.

## Structure

- **`heading-order`:** levels follow the outline, not the size. Change the tag and keep the look with a class. In a reusable card, take the level as a prop.
- **`landmark-one-main`, `bypass`:** put the page content in one `<main>`, in the layout and not in each component.
- **`list`, `listitem`:** only `<li>` directly inside `<ul>` or `<ol>`. A component that returns a `<div>` between them breaks this; use a fragment.
- **`html-has-lang`, `document-title`:** set them in `index.html` or the root layout. `lang` must match the content's language.
- **`meta-viewport`:** remove `user-scalable=no` and `maximum-scale`, which stop people zooming in.
- **`tabindex`:** use only 0 and -1. Fix the DOM order instead of numbering elements.

## ARIA

- **`aria-allowed-attr`, `aria-roles`, `aria-required-*`:** the role and attributes don't fit together. Removing the ARIA and using the native element is usually the fix.
- **`aria-hidden-focus`:** something hidden from screen readers can still be focused. Don't render it, or set `inert` (a boolean prop from React 19).
- **`duplicate-id-aria`:** use `useId()`.
- Backfires: `role="button"` on a `div` without `tabIndex` and key handlers. It passes the check and still can't be used from a keyboard.

## Size

**`target-size`.** At least 24×24 CSS pixels, or enough space around it. Add padding and leave the icon alone.
