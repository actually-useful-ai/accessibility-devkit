# @accessibility-devkit/audit

Browser accessibility audits through axe-core, plus jsx-a11y's maintained recommended flat configuration.

```bash
npm install @accessibility-devkit/audit
```

## Browser audit

```js
import { formatReport, runAudit } from '@accessibility-devkit/audit';

const result = await runAudit(document, { level: 'AA' });
console.log(formatReport(result, 'markdown'));
```

AA requests the applicable WCAG 2.0, 2.1, and 2.2 axe tags. Results preserve violations, passes, incomplete checks, and inapplicable rules.

```js
const scoped = await runAudit(document, {
  level: 'AA',
  include: ['#checkout'],
  exclude: ['#known-third-party-widget'],
});
```

```js
const wider = await runAudit(document, { level: 'AA', bestPractices: true });
```

`bestPractices` adds axe's best-practice rules, such as landmark regions, one main landmark, and heading order. They are sound habits, not WCAG success criteria, so report them separately from conformance findings.

`incomplete` is not a pass. Text and markdown reports name the checks that need review. Review it manually in the browser and continue with keyboard, screen-reader, zoom, reflow, forced-color, and human testing.

## ESLint

```js
// eslint.config.js
import { eslintConfig } from '@accessibility-devkit/audit';

// Without `files`, ESLint checks only .js, .mjs and .cjs.
export default [{ ...eslintConfig, files: ['**/*.{js,jsx}'] }];
```

This is `eslint-plugin-jsx-a11y`'s maintained recommended flat configuration, including its own severities and future updates.

For live URLs from a shell, use Deque's maintained CLI instead of adding a browser runtime here:

```bash
npx @axe-core/cli https://example.com
```

Automated findings cover configured rules only and do not establish conformance.

MIT © Luke Steuber.
