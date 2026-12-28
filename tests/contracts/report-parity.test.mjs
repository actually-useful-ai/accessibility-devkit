import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import Ajv2020 from 'ajv/dist/2020.js';

const root = new URL('../../', import.meta.url);
const fixtures = [
  'static-mixed',
  'static-names',
  'static-document',
  'static-hidden-names',
  'static-parser-edges',
].map((name) => ({
  name,
  path: new URL(`spec/fixtures/${name}.html`, root).pathname,
  golden: JSON.parse(readFileSync(new URL(`spec/fixtures/${name}.expected.json`, root), 'utf8')),
}));
const nodeCli = new URL('packages/cli/dist/cli.mjs', root);
const schema = JSON.parse(readFileSync(new URL('spec/report.schema.json', root), 'utf8'));
const pythonEnvironment = {
  ...process.env,
  PYTHONPATH: new URL('python/src', root).pathname,
};

function nodeReport(fixture, extra = []) {
  const result = spawnSync(
    process.execPath,
    [nodeCli.pathname, 'scan', fixture.path, '--profile', 'all', '--format', 'json', ...extra],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 1, result.stderr);
  return JSON.parse(result.stdout);
}

function pythonReport(fixture, extra = []) {
  const result = spawnSync(
    'python3',
    [
      '-m',
      'accessibility_devkit',
      'scan',
      fixture.path,
      '--profile',
      'all',
      '--format',
      'json',
      ...extra,
    ],
    { encoding: 'utf8', env: pythonEnvironment },
  );
  assert.equal(result.status, 1, result.stderr);
  return JSON.parse(result.stdout);
}

function itemContract(item) {
  return {
    ...item,
    location: item.location
      ? {
          line: item.location.line,
          column: item.location.column,
          excerpt: item.location.excerpt ?? null,
        }
      : null,
  };
}

function normalized(report) {
  return {
    schemaVersion: report.schemaVersion,
    version: report.producer.version,
    target: report.target,
    summary: report.summary,
    findings: report.findings.map(itemContract),
    manualChecks: report.manualChecks.map(itemContract),
  };
}

test('Node and Python reports validate against JSON Schema 2020-12', () => {
  const validate = new Ajv2020({ allErrors: true }).compile(schema);
  for (const fixture of fixtures) {
    for (const report of [nodeReport(fixture), pythonReport(fixture)]) {
      assert.equal(validate(report), true, JSON.stringify(validate.errors, null, 2));
    }
  }
});

test('Node and Python scanners emit the same findings and guidance', () => {
  for (const fixture of fixtures) {
    assert.deepEqual(
      normalized(nodeReport(fixture)),
      normalized(pythonReport(fixture)),
      fixture.name,
    );
  }
});

test('serialized scan reports differ only in producer runtime', () => {
  for (const fixture of fixtures) {
    const node = nodeReport(fixture);
    const python = pythonReport(fixture);
    delete node.producer.runtime;
    delete python.producer.runtime;
    assert.equal(JSON.stringify(node), JSON.stringify(python), fixture.name);
  }
});

test('both scanners match the checked-in golden fixture', () => {
  for (const { golden, ...fixture } of fixtures) {
    for (const report of [nodeReport(fixture), pythonReport(fixture)]) {
      assert.deepEqual(report.summary, golden.summary, fixture.name);
      assert.deepEqual(
        report.findings.map(({ ruleId }) => ruleId),
        golden.findings,
        fixture.name,
      );
      assert.deepEqual(
        report.manualChecks.map(({ ruleId }) => ruleId),
        golden.manualChecks,
        fixture.name,
      );
    }
  }
});

test('Node and Python use the same exit codes', () => {
  const commands = [
    ['contrast', '#777777', '#ffffff', '--format', 'json'],
    ['contrast', '#777777', '#ffffff', '--format', 'json', '--fail-on', 'never'],
    ['contrast', 'red', '#ffffff'],
  ];
  for (const command of commands) {
    const node = spawnSync(process.execPath, [nodeCli.pathname, ...command], { encoding: 'utf8' });
    const python = spawnSync('python3', ['-m', 'accessibility_devkit', ...command], {
      encoding: 'utf8',
      env: pythonEnvironment,
    });
    assert.equal(node.status, python.status, command.join(' '));
  }
});

test('a scan of several files names the file for every located item in both runtimes', () => {
  const paths = fixtures.map(({ path }) => path);
  const args = ['scan', ...paths, '--format', 'json'];
  const node = JSON.parse(
    spawnSync(process.execPath, [nodeCli.pathname, ...args], { encoding: 'utf8' }).stdout,
  );
  const python = JSON.parse(
    spawnSync('python3', ['-m', 'accessibility_devkit', ...args], {
      encoding: 'utf8',
      env: pythonEnvironment,
    }).stdout,
  );
  assert.deepEqual(normalized(node), normalized(python));
  for (const item of [...node.findings, ...node.manualChecks]) {
    if (!item.location) continue;
    assert.ok(
      paths.some((path) => item.location.excerpt.startsWith(`${path}: `)),
      `${item.ruleId} does not name its file`,
    );
  }
  const global = node.manualChecks.filter((item) => !item.location).map(({ ruleId }) => ruleId);
  assert.equal(new Set(global).size, global.length, 'page-level checks are listed once');
});
