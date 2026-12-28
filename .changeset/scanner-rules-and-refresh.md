---
'@accessibility-devkit/accommodations': minor
'@accessibility-devkit/audit': minor
'@accessibility-devkit/cli': minor
'@accessibility-devkit/cognitive': minor
'@accessibility-devkit/components': minor
'@accessibility-devkit/core': minor
'@accessibility-devkit/language': minor
'@accessibility-devkit/media': minor
'@accessibility-devkit/motion': minor
'@accessibility-devkit/motor': minor
---

More scanner rules, helpers for modal announcements, reflow and forced colors, and a documentation refresh.

- The scanner reports a missing title, a malformed language tag, buttons and frames without a name, a viewport that stops zoom, roles that do not exist, focusable controls hidden with `aria-hidden`, and empty headings. A page that passed before may now fail. `--fragment` (`fragment` in the API) scans a component without the whole-document rules.
- Autoplaying media is filed under 1.4.2 and 2.2.2, and a timed refresh under 2.2.1. Node columns and excerpts count characters as Python does, so the two runtimes agree after emoji and other wide characters. A page with tens of thousands of tags scans in milliseconds instead of seconds.
- `announceToScreenReader` moves its live region into an open modal dialog, where it can be heard, and accepts a `container`.
- `linkTranscript` sets `aria-details` instead of `aria-describedby`; `addTranscriptLink` adds a visible link to the transcript.
- `findHorizontalOverflow` lists what pushes a page wider than its viewport for a reflow review, and `prefersForcedColors` reports a forced-colors mode.
- `runAudit` takes `bestPractices`, and text and markdown reports name the checks that need review.
- Fixes found in review: a disabled menu item no longer acts on Enter or Space; Escape in a menu inside a dialog closes only the menu; `aria-haspopup="false"` items close the menu; a hidden item never holds the roving tab stop; keyboard dragging ignores arrow keys from fields inside the handle; a track with an empty `src` does not count as captions; `createFlashMeter`, `createDwellActivation` and `createSessionTimeout` refuse settings that could never work; `assessTimeLimit` passes a limit that can be disabled even when it is also marked essential.
- Text output from both CLIs shows the line, column and excerpt of each located finding. An anchor without `href` is no longer reported as a link, `tabindex="1x"` is read the same way in both runtimes, and the Python scanner no longer stops on a malformed CSS number.
