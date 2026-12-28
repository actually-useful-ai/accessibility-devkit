---
'@accessibility-devkit/core': patch
'@accessibility-devkit/cli': patch
'@accessibility-devkit/audit': patch
'@accessibility-devkit/components': patch
'@accessibility-devkit/accommodations': patch
'@accessibility-devkit/motor': patch
'@accessibility-devkit/cognitive': patch
'@accessibility-devkit/language': patch
'@accessibility-devkit/media': patch
'@accessibility-devkit/motion': patch
---

Fixes from a second review of 1.2.0.

- Dialogs: a second custom dialog opened over a first is no longer left inert; the live region stays audible inside a custom dialog; `destroy()` closes an open custom dialog; a native `<dialog>` gets no `tabindex`; a failed `showModal()` falls back to a real modal.
- Menus: a click on an `aria-disabled` link no longer navigates; a vertical menu leaves Left and Right alone; hidden items are skipped.
- Tabs, disclosure and error summary: hidden tabs never take the tab stop; manual tabs give the tab stop back to the selected tab when focus leaves; closing a disclosure returns focus to its button; the error summary follows the GOV.UK structure (`role="alert"` inside a focused container) and its links work for a `<fieldset>`.
- Field memory keeps a password field excluded when a new controller is made for the same form.
- `simulateColorVisionDeficiency` uses the two-plane method for tritanopia. Tritanopia results change: blue and green are no longer merged.
- Scanner: template contents are inert; content after a hidden paragraph is checked; `aria-labelledby` is not followed through a second reference; quotes in unquoted values, end tags with attributes, duplicate attributes, CDATA in SVG and lone CR line breaks are read as browsers read them. A very long `tabindex` no longer stops the Python scan.
- Readability no longer slows down on a long run of `!` or `.`. Error messages from both CLIs escape control characters. The Python CLI reads files as UTF-8 and keeps line endings, so locations match the Node CLI.
- Helpers work on elements from a same-origin iframe. Keyboard dragging ignores arrows held with Alt, Ctrl or Meta. `addTranscriptLink` no longer adds a second link.
