# @accessibility-devkit/cli

Conservative static accessibility checks with explicit manual-review boundaries. Requires Node 22 or newer.

```bash
npm install --global @accessibility-devkit/cli
accessibility-devkit scan ./index.html
```

For one-off use:

```bash
npx @accessibility-devkit/cli contrast '#595959' '#ffffff'
npx @accessibility-devkit/cli scan ./index.html --profile all --format json
```

## Commands

```text
accessibility-devkit scan <files...> [--fragment] [--profile cvi|switch|all] [--format text|json]
accessibility-devkit contrast <foreground> <background> [--level AA|AAA] [--text-size normal|large]
accessibility-devkit readability <file|->
accessibility-devkit timing <policy.json>
```

Every command accepts `--fail-on error|warning|never`. Exit `0` means the selected threshold has no automated finding, `1` means it does, and `2` means the input or command failed. Manual checks never fail CI.

Content inside an element with `hidden` is not checked. Text in an `aria-hidden="true"` element does not count toward a name unless `aria-labelledby` points straight at that element, and an `aria-labelledby` that points only at empty elements does not either. The contents of `<textarea>`, `<title>`, `<script>` and `<style>` are read as text, not markup.

Text output puts the line, column, and source excerpt under each located finding; when several files are scanned the excerpt starts with the file path.

## JSON

`--format json` emits the report contract in [`../../spec/report.schema.json`](../../spec/report.schema.json). Findings include certainty, evidence, WCAG references, remediation, and verification. Manual checks are separate so “no detected violations” cannot be mistaken for “accessible.”

## Rules

Findings come from source alone, so each one says how sure it is. `detected` means the source shows the problem; `potential` means the source suggests it and the rendered page decides.

| Rule                        | Reports                                                               | WCAG 2.2               |
| --------------------------- | --------------------------------------------------------------------- | ---------------------- |
| `document-language`         | No `lang` on the `html` element                                       | 3.1.1                  |
| `document-language-invalid` | A `lang` value that is not a well-formed language tag                 | 3.1.1                  |
| `document-title`            | A missing or empty `title`                                            | 2.4.2                  |
| `image-alt-missing`         | An image, image button, or image map area with no text alternative    | 1.1.1                  |
| `form-label`                | A form control with no label or other name                            | 1.3.1, 3.3.2, 4.1.2    |
| `button-name`               | A button with no text or other name                                   | 4.1.2                  |
| `link-purpose`              | A link with empty or generic text such as “click here”                | 2.4.4                  |
| `frame-title`               | A frame with no title                                                 | 4.1.2                  |
| `meta-viewport`             | A viewport setting that stops or limits zoom                          | 1.4.4                  |
| `aria-role-invalid`         | A `role` value that is not a role an author can use                   | 4.1.2                  |
| `aria-hidden-focus`         | A focusable control carrying `aria-hidden="true"`                     | 4.1.2                  |
| `duplicate-id`              | A repeated `id`; an error when a label or ARIA reference points at it | 1.3.1, 4.1.2           |
| `focus-positive-tabindex`   | A `tabindex` above zero                                               | 2.4.3                  |
| `heading-order`             | A heading level that skips its parent level                           | advisory; 1.3.1, 2.4.6 |
| `empty-heading`             | A heading with no text                                                | advisory; 1.3.1, 2.4.6 |

Values a template fills in later, such as `lang="{{ locale }}"`, are left alone. The scanner also lists manual checks it cannot settle from source: rendered contrast, color-only cues, landmarks, decorative images, layout tables, small targets, and autoplaying media or timed refreshes.

`--fragment` scans a component or partial: the rules about the whole document (`document-language`, `document-language-invalid`, `document-title`) are skipped.

## Profiles

- `switch` adds Switch Control, timing preference, focus reachability, and simple-action verification.
- `cvi` adds individualized visual-complexity, salience, fatigue, clutter, motion, and multisensory review.
- `all` adds both.

Never treat a CVI palette or contrast ratio as universally safe. Treat static target dimensions as manual clues until someone reviews rendered size, spacing, and exceptions.

Live URLs require a browser and assistive-technology follow-up. Use the maintained browser runner:

```bash
npx @axe-core/cli https://example.com
```

MIT © Luke Steuber.
