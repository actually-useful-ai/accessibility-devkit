# @accessibility-devkit/accommodations

## 1.2.1

### Patch Changes

- 1f188c1: Fixes from a second review of 1.2.0.

  - Dialogs: a second custom dialog opened over a first is no longer left inert; the live region stays audible inside a custom dialog; `destroy()` closes an open custom dialog; a native `<dialog>` gets no `tabindex`; a failed `showModal()` falls back to a real modal.
  - Menus: a click on an `aria-disabled` link no longer navigates; a vertical menu leaves Left and Right alone; hidden items are skipped.
  - Tabs, disclosure and error summary: hidden tabs never take the tab stop; manual tabs give the tab stop back to the selected tab when focus leaves; closing a disclosure returns focus to its button; the error summary follows the GOV.UK structure (`role="alert"` inside a focused container) and its links work for a `<fieldset>`.
  - Field memory keeps a password field excluded when a new controller is made for the same form.
  - `simulateColorVisionDeficiency` uses the two-plane method for tritanopia. Tritanopia results change: blue and green are no longer merged.
  - Scanner: template contents are inert; content after a hidden paragraph is checked; `aria-labelledby` is not followed through a second reference; quotes in unquoted values, end tags with attributes, duplicate attributes, CDATA in SVG and lone CR line breaks are read as browsers read them. A very long `tabindex` no longer stops the Python scan.
  - Readability no longer slows down on a long run of `!` or `.`. Error messages from both CLIs escape control characters. The Python CLI reads files as UTF-8 and keeps line endings, so locations match the Node CLI.
  - Helpers work on elements from a same-origin iframe. Keyboard dragging ignores arrows held with Alt, Ctrl or Meta. `addTranscriptLink` no longer adds a second link.

- Updated dependencies [1f188c1]
  - @accessibility-devkit/core@1.2.1

## 1.2.0

### Minor Changes

- 8f23ec0: Fix 57 reproduced defects. The ones that change what callers see:

  - `makePointerCancellable` buttons work from the keyboard, switch access and screen readers again.
  - `createFieldMemory` never stores passwords, one-time codes, card details, hidden or file inputs, and restores checkboxes, radio buttons and selects.
  - `createSessionTimeout` throws a `RangeError` for a timeout that could never warn or would overflow the browser timer, and no longer restarts after it expires.
  - Roving tabindex, dialogs and menus follow the ARIA Authoring Practices for disabled items, selected tabs, Escape, Tab, right-to-left and native `<dialog>`. A menu now closes when an item is chosen.
  - The scanner accepts wrapped labels, reports unnamed image buttons and image map areas, ignores comments and scripts, and treats a repeated `id` as an error only when something refers to it. A scan of several files names the file on every item.
  - `findNearestPassingColor` throws a `RangeError` when no color can pass instead of returning one that fails. `assessTimeLimit` accepts `limitMs` and passes limits longer than 20 hours.
  - `@accessibility-devkit/audit` can be imported as an ES module.

- 70f5ba2: More scanner rules, helpers for modal announcements, reflow and forced colors, and a documentation refresh.

  - The scanner reports a missing title, a malformed language tag, buttons and frames without a name, a viewport that stops zoom, roles that do not exist, focusable controls hidden with `aria-hidden`, and empty headings. A page that passed before may now fail. `--fragment` (`fragment` in the API) scans a component without the whole-document rules.
  - Autoplaying media is filed under 1.4.2 and 2.2.2, and a timed refresh under 2.2.1. Node columns and excerpts count characters as Python does, so the two runtimes agree after emoji and other wide characters. A page with tens of thousands of tags scans in milliseconds instead of seconds.
  - `announceToScreenReader` moves its live region into an open modal dialog, where it can be heard, and accepts a `container`.
  - `linkTranscript` sets `aria-details` instead of `aria-describedby`; `addTranscriptLink` adds a visible link to the transcript.
  - `findHorizontalOverflow` lists what pushes a page wider than its viewport for a reflow review, and `prefersForcedColors` reports a forced-colors mode.
  - `runAudit` takes `bestPractices`, and text and markdown reports name the checks that need review.
  - Fixes found in review: a disabled menu item no longer acts on Enter or Space; Escape in a menu inside a dialog closes only the menu; `aria-haspopup="false"` items close the menu; a hidden item never holds the roving tab stop; keyboard dragging ignores arrow keys from fields inside the handle; a track with an empty `src` does not count as captions; `createFlashMeter`, `createDwellActivation` and `createSessionTimeout` refuse settings that could never work; `assessTimeLimit` passes a limit that can be disabled even when it is also marked essential.
  - Text output from both CLIs shows the line, column and excerpt of each located finding. An anchor without `href` is no longer reported as a link, `tabindex="1x"` is read the same way in both runtimes, and the Python scanner no longer stops on a malformed CSS number.
  - New in `components`: `createDisclosure`, `createTabs` and `createErrorSummary`. A dialog that is not a `<dialog>` element now makes the rest of the page inert while open, and `destroy()` closes an open dialog. Arrow keys on native radio buttons are left to the browser.
  - `simulateColorVisionDeficiency` works in linear light. Simulated colors change: saturated colors were too dark before (pure red in greyscale was `#363636`, now `#7f7f7f`). `@bjornlu/colorblind` is no longer a dependency.
  - The scanner ignores content inside `hidden` elements, does not count `aria-hidden` text or empty `aria-labelledby` targets as a name, reads `<textarea>` and `<title>` contents as text, accepts a label as a button's name, reports a linked `<area>` with empty `alt`, decodes character references, and reports focusable controls under an `aria-hidden` ancestor.
  - Readability counts a sentence that ends inside a quote or bracket, and no longer splits at `Dr.` or `e.g.`. Scores for such text change.
  - `annotateAbbreviations` takes `{ expandFirstUse: true }`. Field memory keeps a password field excluded after it is renamed or replaced. Typography restore keeps `!important`.
  - `assessTimeLimit` and the `timing` command refuse a policy whose flags are not true or false.
  - Each package's ES module entry now has its own type declarations.

### Patch Changes

- Updated dependencies [8f23ec0]
- Updated dependencies [70f5ba2]
  - @accessibility-devkit/core@1.2.0

## 1.1.2

### Patch Changes

- Updated dependencies [c0aa618]
  - @accessibility-devkit/core@1.1.2
