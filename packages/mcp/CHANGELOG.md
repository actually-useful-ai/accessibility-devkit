# @accessibility-devkit/mcp

## 0.2.1

### Patch Changes

- Updated dependencies [1f188c1]
  - @accessibility-devkit/core@1.2.1
  - @accessibility-devkit/cli@1.2.1

## 0.2.0

### Minor Changes

- `scan_source` takes `fragment` for a component or partial, so the whole-document rules are skipped.
- `assess_timing` refuses a policy whose flags are not true or false.
- The ES module entry has its own type declarations.

### Patch Changes

- Updated dependencies [8f23ec0]
- Updated dependencies [70f5ba2]
  - @accessibility-devkit/cli@1.2.0
  - @accessibility-devkit/core@1.2.0

## 0.1.0

### Minor Changes

- f1db3fa: Recover contextual drafting and provider adapters from the archived prototype,
  and expose deterministic checks through a genuine stdio MCP server. Drafts retain
  explicit human-review boundaries and remain separate from deterministic reports.
