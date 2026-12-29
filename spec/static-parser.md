# Static source parsing

The implementations in `packages/cli/src/scanner.ts` and
`python/src/accessibility_devkit/scanner.py` share the report contract. Serialized
reports differ only in the producer runtime. `fixtures/static-parser-edges.html`
and its expected JSON file cover malformed markup, inert content, reference
names, whitespace, and original source locations.

Tag and attribute boundaries use only tab, LF, FF, CR, and space. The first
attribute occurrence wins, including case variants. Quotes start quoted values
only at the beginning of a value after `=` and optional ASCII whitespace. Raw
text ends at a matching name followed by ASCII whitespace, `/`, or `>`; the end
tag extends through the next `>`.

Template contents form isolated fragments. They contribute no findings, IDs,
labels, or text alternatives to the containing document. Block starts that imply
a paragraph end close its open descendants before inheriting hidden state or
collecting name content. SVG and MathML CDATA contributes literal text; HTML
CDATA is a bogus comment ending at the first `>`.

An `aria-labelledby` target contributes its own content and alternatives without
following another `aria-labelledby`. Directly referenced hidden content remains
available. Name normalization preserves the shared existing whitespace set:
U+0085 remains text, while U+00A0, U+2028, U+FEFF, and U+3000 collapse to spaces.

Tab order checks retain leading-integer behavior: optional shared leading
whitespace, an optional sign, and ASCII digits. Trailing non-digits end the
integer, so `1x` remains positive. Sign and zero checks in Python do not convert
an unbounded digit string. Negative zero is nonnegative.

CRLF counts as one line break, and a lone CR also starts a line. Columns count
Unicode characters. Excerpts collapse whitespace without rewriting the source.
The fixture preserves literal CR and CRLF and intentionally malformed markup.
Direct-call tests cover source positions independently of file input behavior.

Parsing advances through source ranges once, with indexed open-element
positions, bounded text summaries, and no recursive reference traversal. The
existing large-page and deep-nesting checks remain in the paired test suites.
This scanner remains a source-level approximation rather than a browser tree
builder or a complete accessible-name implementation.

Validation on 2026-12-27 used the local Beast checkout: 58 command-line package
tests, 48 Python tests, and six report contract tests passed. Formatting and
lint validation passed. File input behavior is outside this change; there are
no pending scanner changes. Rollback consists of restoring the two
scanner implementations and their paired tests together, and removing the new
fixture pair, its registration, its formatting exclusion, and this note.
