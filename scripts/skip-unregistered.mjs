// Trusted publishing from CI works only for a package that already exists on
// npm. A package that has never been published is marked private for this run
// so the rest of the release is not stopped by it; it needs a first manual
// publish before CI can take over.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const root = new URL('../packages/', import.meta.url);
for (const name of readdirSync(root)) {
  const path = new URL(`${name}/package.json`, root);
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  if (manifest.private) continue;
  try {
    execFileSync('npm', ['view', manifest.name, 'name'], { stdio: 'pipe' });
  } catch (error) {
    if (!String(error.stderr).includes('E404')) throw error;
    manifest.private = true;
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`${manifest.name} is not on npm yet; left out of this release`);
  }
}
