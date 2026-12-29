import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { executeCommand } from './command';

function jsonResult(result: Awaited<ReturnType<typeof executeCommand>>) {
  return JSON.parse(result.stdout) as {
    schemaVersion: string;
    producer: { runtime: string };
    summary: { findings: number; manualChecks: number };
    findings: Array<{ ruleId: string }>;
  };
}

describe('CLI command contract', () => {
  it('returns 1 for a contrast error and 0 when configured never to fail', async () => {
    const failing = await executeCommand(['contrast', '#777777', '#ffffff', '--format', 'json']);
    expect(failing.exitCode).toBe(1);
    expect(jsonResult(failing).findings[0].ruleId).toBe('contrast-text');

    const advisory = await executeCommand([
      'contrast',
      '#777777',
      '#ffffff',
      '--format',
      'json',
      '--fail-on',
      'never',
    ]);
    expect(advisory.exitCode).toBe(0);
  });

  it('returns 2 for invalid input', async () => {
    const result = await executeCommand(['contrast', 'red', '#fff']);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toMatch(/hex color/i);
  });

  it('uses the exact timing boundaries', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'a11y-timing-'));
    const passingPath = join(directory, 'passing.json');
    const failingPath = join(directory, 'failing.json');
    writeFileSync(passingPath, JSON.stringify({ warningDurationMs: 20_000, extensionCount: 10 }));
    writeFileSync(failingPath, JSON.stringify({ warningDurationMs: 19_999, extensionCount: 10 }));

    expect((await executeCommand(['timing', passingPath, '--format', 'json'])).exitCode).toBe(0);
    expect((await executeCommand(['timing', failingPath, '--format', 'json'])).exitCode).toBe(1);
  });

  it('writes control characters in text output as escapes and shows where a finding is', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'a11y-scan-'));
    const path = join(directory, 'escape.html');
    writeFileSync(
      path,
      '<html lang="en"><title>Page</title><img src="x" data-a="\u001b[31mred\u202e"></html>',
    );

    const { stdout } = await executeCommand(['scan', path]);
    expect(stdout).toContain('line 1, column 36: <img src="x" data-a="\\u001b[31mred\\u202e">');
    expect(stdout).not.toContain('\u001b');
  });

  it('writes control characters in an error as escapes', async () => {
    const { exitCode, stderr } = await executeCommand(['\u001b[2J']);
    expect(exitCode).toBe(2);
    expect(stderr).toContain('\\u001b[2J');
    expect(stderr).not.toContain('\u001b');
  });

  it('keeps manual checks from failing CI', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'a11y-scan-'));
    const path = join(directory, 'manual-only.html');
    writeFileSync(
      path,
      '<html lang="en"><title>Page</title><main><img src="dot.png" alt=""></main></html>',
    );

    const result = await executeCommand(['scan', path, '--format', 'json', '--profile', 'all']);
    const report = jsonResult(result);
    expect(result.exitCode).toBe(0);
    expect(report.summary.findings).toBe(0);
    expect(report.summary.manualChecks).toBeGreaterThan(0);
  });

  it('emits the same versioned report envelope for readability', async () => {
    const result = await executeCommand(['readability', '-', '--format', 'json'], {
      stdin: 'We can help. Ask us any time.',
    });
    const report = jsonResult({ ...result, stdout: result.stdout });
    expect(report.schemaVersion).toBe('1.0.0');
    expect(report.producer.runtime).toBe('node');
  });

  it('names the file for every located item when several files are scanned', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'a11y-merge-'));
    const first = join(directory, 'first.html');
    const second = join(directory, 'second.html');
    writeFileSync(
      first,
      '<html lang="en"><title>Page</title><main><img src="a.png"></main></html>',
    );
    writeFileSync(
      second,
      '<html lang="en"><title>Page</title><main><img src="b.png"></main></html>',
    );

    const result = await executeCommand(['scan', first, second, '--format', 'json']);
    const report = JSON.parse(result.stdout) as {
      findings: Array<{ ruleId: string; location: { excerpt: string } }>;
      manualChecks: Array<{ ruleId: string; location?: { excerpt: string } }>;
    };
    expect(report.findings.map(({ location }) => location.excerpt.split(': ')[0])).toEqual([
      first,
      second,
    ]);
    const located = report.manualChecks.filter(({ location }) => location);
    expect(
      located.every(({ location }) =>
        [first, second].some((path) => location?.excerpt.startsWith(`${path}: `)),
      ),
    ).toBe(true);
    const global = report.manualChecks.filter(({ location }) => !location);
    expect(new Set(global.map(({ ruleId }) => ruleId)).size).toBe(global.length);
  });

  it('cites only the enhanced criterion when a pair meets the minimum', async () => {
    const enhanced = await executeCommand([
      'contrast',
      '#767676',
      '#ffffff',
      '--level',
      'AAA',
      '--format',
      'json',
    ]);
    expect(JSON.parse(enhanced.stdout).findings[0].wcag).toEqual(['1.4.6']);

    const minimum = await executeCommand(['contrast', '#777777', '#ffffff', '--format', 'json']);
    expect(JSON.parse(minimum.stdout).findings[0].wcag).toEqual(['1.4.3', '1.4.6']);
  });

  it('never shows a failing ratio as the threshold it misses', async () => {
    // 4.4999:1, which rounds to 4.50 but does not pass.
    const result = await executeCommand(['contrast', '#006ffb', '#ffffff', '--format', 'json']);
    const [finding] = JSON.parse(result.stdout).findings as Array<{ message: string }>;
    expect(finding.message).not.toMatch(/4\.50:1/);
  });

  it('passes a time limit longer than 20 hours', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'a11y-timing-'));
    const path = join(directory, 'long.json');
    writeFileSync(path, JSON.stringify({ limitMs: 20 * 60 * 60 * 1000 + 1 }));
    expect((await executeCommand(['timing', path, '--format', 'json'])).exitCode).toBe(0);
  });
});
