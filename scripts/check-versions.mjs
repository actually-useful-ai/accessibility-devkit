// Every place the release version is written must agree, and when a tag is
// given it must match too. Run before anything is published: a tag that does
// not match the manifests would otherwise be found only after the upload.
import { readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const json = (path) => JSON.parse(read(path));
const capture = (path, pattern) => {
  const match = pattern.exec(read(path));
  if (!match) throw new Error(`${path}: no version found`);
  return match[1];
};

// assist and mcp are versioned on their own and are not part of the release tag.
const independent = new Set(['assist', 'mcp']);
const versions = new Map();
for (const name of readdirSync(new URL('../packages', import.meta.url))) {
  if (independent.has(name)) continue;
  versions.set(`packages/${name}/package.json`, json(`packages/${name}/package.json`).version);
}
versions.set(
  'packages/cli/src/report.ts',
  capture('packages/cli/src/report.ts', /RUNTIME_VERSION = '([^']+)'/),
);
versions.set('python/pyproject.toml', capture('python/pyproject.toml', /^version = "([^"]+)"/m));
versions.set(
  'python/src/accessibility_devkit/__init__.py',
  capture('python/src/accessibility_devkit/__init__.py', /__version__ = "([^"]+)"/),
);
versions.set(
  'python/src/accessibility_devkit/report.py',
  capture('python/src/accessibility_devkit/report.py', /RUNTIME_VERSION = "([^"]+)"/),
);
for (const path of [
  '.claude-plugin/plugin.json',
  '.codex-plugin/plugin.json',
  '.cursor-plugin/plugin.json',
]) {
  versions.set(path, json(path).version);
}
versions.set(
  '.claude-plugin/marketplace.json',
  json('.claude-plugin/marketplace.json').plugins[0].version,
);
const cursor = json('.cursor-plugin/marketplace.json');
versions.set('.cursor-plugin/marketplace.json (metadata)', cursor.metadata.version);
versions.set('.cursor-plugin/marketplace.json (plugin)', cursor.plugins[0].version);

const tag = process.argv[2]?.replace(/^refs\/tags\//, '');
const expected = tag ? tag.replace(/^v/, '') : versions.get('packages/core/package.json');
const wrong = [...versions].filter(([, version]) => version !== expected);
if (wrong.length) {
  console.error(`Expected ${expected}${tag ? ` from tag ${tag}` : ''}:`);
  for (const [path, version] of wrong) console.error(`  ${path} is ${version}`);
  process.exit(1);
}
console.log(`${versions.size} version declarations agree on ${expected}`);
