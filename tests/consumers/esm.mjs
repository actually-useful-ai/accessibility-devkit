import assert from 'node:assert/strict';

import { getContrastRatio } from '../../packages/core/dist/index.mjs';

assert.equal(getContrastRatio('#000', '#fff'), 21);

// The audit package wraps a CommonJS plugin; it has to load as an ES module too.
const { eslintConfig } = await import('../../packages/audit/dist/index.mjs');
assert.equal(eslintConfig.rules['jsx-a11y/alt-text'], 'error');
