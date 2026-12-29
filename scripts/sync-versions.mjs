// `changeset version` updates the package manifests and changelogs. The same
// version is also written in the two CLI runtimes, the Python package and the
// plugin manifests; this copies it there so scripts/check-versions.mjs passes.
import { readFileSync, writeFileSync } from 'node:fs';

const at = (path) => new URL(`../${path}`, import.meta.url);
const version = JSON.parse(readFileSync(at('packages/core/package.json'), 'utf8')).version;

function replace(path, pattern, replacement) {
  const before = readFileSync(at(path), 'utf8');
  if (!pattern.test(before)) throw new Error(`${path}: no version found`);
  writeFileSync(at(path), before.replace(pattern, replacement));
}

function edit(path, change) {
  const manifest = JSON.parse(readFileSync(at(path), 'utf8'));
  change(manifest);
  writeFileSync(at(path), `${JSON.stringify(manifest, null, 2)}\n`);
}

replace(
  'packages/cli/src/report.ts',
  /RUNTIME_VERSION = '[^']+'/,
  `RUNTIME_VERSION = '${version}'`,
);
replace('python/pyproject.toml', /^version = "[^"]+"/m, `version = "${version}"`);
replace(
  'python/src/accessibility_devkit/__init__.py',
  /__version__ = "[^"]+"/,
  `__version__ = "${version}"`,
);
replace(
  'python/src/accessibility_devkit/report.py',
  /RUNTIME_VERSION = "[^"]+"/,
  `RUNTIME_VERSION = "${version}"`,
);
for (const path of [
  '.claude-plugin/plugin.json',
  '.codex-plugin/plugin.json',
  '.cursor-plugin/plugin.json',
]) {
  edit(path, (manifest) => {
    manifest.version = version;
  });
}
edit('.claude-plugin/marketplace.json', (manifest) => {
  manifest.plugins[0].version = version;
});
edit('.cursor-plugin/marketplace.json', (manifest) => {
  manifest.metadata.version = version;
  manifest.plugins[0].version = version;
});
console.log(`Version declarations set to ${version}`);
