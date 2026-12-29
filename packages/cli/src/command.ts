import { readFileSync } from 'node:fs';

import {
  analyzeReadableText,
  assessTimeLimit,
  getContrastRatio,
  meetsContrastThreshold,
  type ContrastLevel,
  type TextSize,
  type TimeLimitPolicy,
} from '@accessibility-devkit/core';

import {
  RUNTIME_VERSION,
  SCHEMA_VERSION,
  summarize,
  type AccessibilityReport,
  type Profile,
  type ReportItem,
  type Severity,
} from './report';
import { scanSource } from './scanner';

type OutputFormat = 'text' | 'json';
type FailOn = 'error' | 'warning' | 'never';

export interface CommandEnvironment {
  stdin?: string;
  runtime?: 'node' | 'python';
}

export interface CommandResult {
  exitCode: 0 | 1 | 2;
  stdout: string;
  stderr: string;
}

interface ParsedArguments {
  positionals: string[];
  format: OutputFormat;
  failOn: FailOn;
  profile?: Profile;
  fragment?: boolean;
  level: ContrastLevel;
  textSize: TextSize;
}

function parseArguments(args: string[]): ParsedArguments {
  const parsed: ParsedArguments = {
    positionals: [],
    format: 'text',
    failOn: 'error',
    level: 'AA',
    textSize: 'normal',
  };

  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];
    const next = args[index + 1];
    if (value === '--fragment') {
      parsed.fragment = true;
    } else if (value === '--format' && next) {
      if (!['text', 'json'].includes(next)) throw new TypeError('--format must be text or json.');
      parsed.format = next as OutputFormat;
      index += 1;
    } else if (value === '--fail-on' && next) {
      if (!['error', 'warning', 'never'].includes(next)) {
        throw new TypeError('--fail-on must be error, warning, or never.');
      }
      parsed.failOn = next as FailOn;
      index += 1;
    } else if (value === '--profile' && next) {
      if (!['cvi', 'switch', 'all'].includes(next)) {
        throw new TypeError('--profile must be cvi, switch, or all.');
      }
      parsed.profile = next as Profile;
      index += 1;
    } else if (value === '--level' && next) {
      if (!['AA', 'AAA'].includes(next)) throw new TypeError('--level must be AA or AAA.');
      parsed.level = next as ContrastLevel;
      index += 1;
    } else if (value === '--text-size' && next) {
      if (!['normal', 'large'].includes(next)) {
        throw new TypeError('--text-size must be normal or large.');
      }
      parsed.textSize = next as TextSize;
      index += 1;
    } else if (value.startsWith('--')) {
      throw new TypeError(`Unknown option: ${value}`);
    } else {
      parsed.positionals.push(value);
    }
  }

  return parsed;
}

function report(
  runtime: 'node' | 'python',
  target: AccessibilityReport['target'],
  findings: ReportItem[],
  manualChecks: ReportItem[] = [],
): AccessibilityReport {
  return {
    schemaVersion: SCHEMA_VERSION,
    producer: { name: 'accessibility-devkit', version: RUNTIME_VERSION, runtime },
    target,
    summary: summarize(findings, manualChecks),
    findings,
    manualChecks,
  };
}

function makeItem(
  values: Partial<ReportItem> & Pick<ReportItem, 'ruleId' | 'message'>,
): ReportItem {
  return {
    classification: 'normative',
    certainty: 'detected',
    severity: 'error',
    evidence: 'computed',
    wcag: [],
    location: null,
    remediation: 'Review and correct the reported accessibility concern.',
    verification: 'Repeat the check and complete the relevant human or browser verification.',
    ...values,
  };
}

function hasFailure(findings: ReportItem[], failOn: FailOn): boolean {
  if (failOn === 'never') return false;
  const severities: Severity[] = failOn === 'warning' ? ['error', 'warning'] : ['error'];
  return findings.some((finding) => severities.includes(finding.severity));
}

function formatText(value: AccessibilityReport): string {
  const lines = [
    `Accessibility Devkit — ${value.target.value}`,
    `${value.summary.findings} finding(s), ${value.summary.manualChecks} manual check(s)`,
  ];
  const located = (entry: ReportItem, prefix: string): string[] => [
    `${prefix}${entry.ruleId}: ${entry.message}`,
    ...(entry.location
      ? [
          `    line ${entry.location.line}, column ${entry.location.column}: ${entry.location.excerpt ?? ''}`.trimEnd(),
        ]
      : []),
  ];
  for (const finding of value.findings) {
    lines.push(...located(finding, `[${finding.severity.toUpperCase()}] `));
  }
  if (value.manualChecks.length) {
    lines.push('Manual verification still required:');
    for (const check of value.manualChecks) lines.push(...located(check, '- '));
  }
  return `${lines.map(printable).join('\n')}\n`;
}

/**
 * Text output goes to a terminal, and excerpts come from the scanned file, so
 * control characters and direction overrides are written as escapes instead.
 */
function printable(line: string): string {
  return line.replace(
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

function output(value: AccessibilityReport, format: OutputFormat): string {
  return format === 'json' ? `${JSON.stringify(value, null, 2)}\n` : formatText(value);
}

function mergeScans(reports: AccessibilityReport[], paths: string[]): AccessibilityReport {
  // Every item that points at a place in a file also says which file.
  const withPath = (items: ReportItem[], reportIndex: number): ReportItem[] =>
    items.map((entry) => ({
      ...entry,
      location: entry.location
        ? {
            ...entry.location,
            excerpt: `${paths[reportIndex]}: ${entry.location.excerpt ?? ''}`.trim(),
          }
        : null,
    }));
  const findings = reports.flatMap((entry, index) => withPath(entry.findings, index));
  // Checks that apply to a whole page are listed once, not once per file.
  const seenGlobal = new Set<string>();
  const manualChecks = reports
    .flatMap((entry, index) => withPath(entry.manualChecks, index))
    .filter((check) => {
      if (check.location) return true;
      if (seenGlobal.has(check.ruleId)) return false;
      seenGlobal.add(check.ruleId);
      return true;
    });
  return report('node', { kind: 'file', value: paths.join(', ') }, findings, manualChecks);
}

function scanCommand(positionals: string[], options: ParsedArguments): AccessibilityReport {
  if (positionals.length === 0) throw new TypeError('scan requires at least one file.');
  if (positionals.some((path) => /^https?:\/\//i.test(path))) {
    throw new TypeError('Live URLs use the maintained browser runner: npx @axe-core/cli <url>');
  }
  const reports = positionals.map((path) =>
    scanSource(readFileSync(path, 'utf8'), {
      target: path,
      profile: options.profile,
      fragment: options.fragment,
    }),
  );
  return reports.length === 1 ? reports[0] : mergeScans(reports, positionals);
}

function contrastCommand(positionals: string[], options: ParsedArguments): AccessibilityReport {
  if (positionals.length !== 2) {
    throw new TypeError('contrast requires a foreground and background hex color.');
  }
  const [foreground, background] = positionals;
  const ratio = getContrastRatio(foreground, background);
  const passes = meetsContrastThreshold(foreground, background, options.level, options.textSize);
  // Round down, so a failing ratio is never shown as the threshold it misses.
  const shown = (Math.floor(ratio * 100) / 100).toFixed(2);
  const findings = passes
    ? []
    : [
        makeItem({
          ruleId: 'contrast-text',
          message: `Contrast is ${shown}:1 and does not meet ${options.level} for ${options.textSize} text.`,
          // A pair can miss the enhanced threshold (1.4.6) while meeting the minimum (1.4.3).
          wcag: meetsContrastThreshold(foreground, background, 'AA', options.textSize)
            ? ['1.4.6']
            : ['1.4.3', '1.4.6'],
          remediation:
            'Change the foreground or background until the applicable contrast threshold is met.',
          verification: 'Measure the final computed colors in every rendered state.',
        }),
      ];
  return report('node', { kind: 'colors', value: `${foreground} on ${background}` }, findings);
}

function readabilityCommand(
  positionals: string[],
  environment: CommandEnvironment,
): AccessibilityReport {
  if (positionals.length !== 1) throw new TypeError('readability requires one file path or -.');
  const path = positionals[0];
  const text = path === '-' ? (environment.stdin ?? '') : readFileSync(path, 'utf8');
  const analysis = analyzeReadableText(text);
  const findings =
    analysis.fleschKincaidGrade > 9
      ? [
          makeItem({
            ruleId: 'readability-english',
            classification: 'advisory',
            certainty: 'potential',
            severity: 'warning',
            message: `The English-specific estimate is grade ${analysis.fleschKincaidGrade}.`,
            wcag: ['3.1.5'],
            remediation:
              'Shorten sentences, explain specialist terms, and test the revised content with readers.',
            verification:
              'Treat the score as a writing clue; test comprehension with the intended audience.',
          }),
        ]
      : [];
  const manualChecks = [
    makeItem({
      ruleId: 'readability-comprehension',
      classification: 'advisory',
      certainty: 'manual',
      severity: 'info',
      evidence: 'human',
      message: `English heuristic: ${analysis.words} words, grade ${analysis.fleschKincaidGrade}, reading ease ${analysis.fleschReadingEase}.`,
      remediation:
        'Revise for the audience’s vocabulary, context, and task, not a target score alone.',
      verification: 'Test understanding and task completion with representative readers.',
    }),
  ];
  return report(
    'node',
    { kind: path === '-' ? 'stdin' : 'text', value: path },
    findings,
    manualChecks,
  );
}

function timingCommand(positionals: string[]): AccessibilityReport {
  if (positionals.length !== 1) throw new TypeError('timing requires one policy JSON file.');
  const path = positionals[0];
  const policy = JSON.parse(readFileSync(path, 'utf8')) as TimeLimitPolicy;
  const assessment = assessTimeLimit(policy);
  const shared = {
    ruleId: 'timing-adjustable',
    message: assessment.reason,
    wcag: ['2.2.1'],
    remediation:
      'Allow disabling, at least ten-times adjustment, or a 20-second warning with at least ten extensions. A limit longer than 20 hours is exempt.',
    verification: 'Exercise the complete time-limit policy and any claimed exception in context.',
  };
  const findings = assessment.status === 'fails' ? [makeItem(shared)] : [];
  const manualChecks =
    assessment.status === 'manual'
      ? [
          makeItem({
            ...shared,
            certainty: 'manual',
            severity: 'info',
            evidence: 'human',
          }),
        ]
      : [];
  return report('node', { kind: 'policy', value: path }, findings, manualChecks);
}

export async function executeCommand(
  args: string[],
  environment: CommandEnvironment = {},
): Promise<CommandResult> {
  try {
    const [command, ...rest] = args;
    if (!command)
      throw new TypeError('A command is required: scan, contrast, readability, or timing.');
    const options = parseArguments(rest);
    let result: AccessibilityReport;
    if (command === 'scan') result = scanCommand(options.positionals, options);
    else if (command === 'contrast') result = contrastCommand(options.positionals, options);
    else if (command === 'readability')
      result = readabilityCommand(options.positionals, environment);
    else if (command === 'timing') result = timingCommand(options.positionals);
    else throw new TypeError(`Unknown command: ${command}`);

    if (environment.runtime) result.producer.runtime = environment.runtime;
    return {
      exitCode: hasFailure(result.findings, options.failOn) ? 1 : 0,
      stdout: output(result, options.format),
      stderr: '',
    };
  } catch (error) {
    return {
      exitCode: 2,
      stdout: '',
      stderr: `${printable(error instanceof Error ? error.message : String(error))}\n`,
    };
  }
}
