import {
  RUNTIME_VERSION,
  SCHEMA_VERSION,
  summarize,
  type AccessibilityReport,
  type Profile,
  type ReportItem,
  type SourceLocation,
} from './report';

export interface ScanOptions {
  target: string;
  profile?: Profile;
  runtime?: 'node' | 'python';
}

interface TagToken {
  name: string;
  attributes: Record<string, string>;
  index: number;
  /** Offset just past the tag's closing bracket. */
  end: number;
  location: SourceLocation;
}

// Line starts for the source being scanned, computed once. Counting newlines
// from the top for every tag made a large page take seconds.
let lineIndex: { source: string; starts: number[] } = { source: '', starts: [0] };

function lineStartsOf(source: string): number[] {
  if (lineIndex.source !== source) {
    const starts = [0];
    for (let at = source.indexOf('\n'); at >= 0; at = source.indexOf('\n', at + 1)) {
      starts.push(at + 1);
    }
    lineIndex = { source, starts };
  }
  return lineIndex.starts;
}

function locationAt(source: string, index: number, excerpt: string): SourceLocation {
  const starts = lineStartsOf(source);
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle] <= index) low = middle;
    else high = middle - 1;
  }
  return {
    line: low + 1,
    column: index - starts[low] + 1,
    excerpt: excerpt.replace(/\s+/g, ' ').trim().slice(0, 160),
  };
}

function parseAttributes(raw: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  for (const match of raw.matchAll(pattern)) {
    attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attributes;
}

/**
 * Blank whole elements, and optionally comments, while keeping every offset
 * and line number. One pass: once a kind has no closing tag left it is not
 * searched for again, so unclosed openers cannot make this quadratic.
 */
function blankSpans(source: string, names: string[], comments: boolean): string {
  const opener = new RegExp(`${comments ? '<!--|' : ''}<(${names.join('|')})\\b`, 'gi');
  const closers = new Map<string, RegExp>();
  const exhausted = new Set<string>();
  let result = '';
  let copied = 0;
  for (let match = opener.exec(source); match; match = opener.exec(source)) {
    const kind = match[1]?.toLowerCase() ?? '-->';
    if (exhausted.has(kind)) continue;
    let end = -1;
    if (kind === '-->') {
      const at = source.indexOf('-->', match.index + 4);
      if (at >= 0) end = at + 3;
    } else {
      const closer = closers.get(kind) ?? new RegExp(`</${kind}\\s*>`, 'gi');
      closers.set(kind, closer);
      closer.lastIndex = opener.lastIndex;
      const close = closer.exec(source);
      if (close) end = close.index + close[0].length;
    }
    if (end < 0) {
      exhausted.add(kind);
      continue;
    }
    result +=
      source.slice(copied, match.index) + source.slice(match.index, end).replace(/[^\n]/g, ' ');
    copied = end;
    opener.lastIndex = end;
  }
  return result + source.slice(copied);
}

/** Blank comments, scripts, and styles while keeping every offset and line number. */
function maskNonMarkup(source: string): string {
  return blankSpans(source, ['script', 'style'], true);
}

function tagsIn(source: string): TagToken[] {
  const tags: TagToken[] = [];
  // Quoted attribute values may contain angle brackets.
  const pattern = /<([a-zA-Z][\w:-]*)((?:\s(?:"[^"]*"|'[^']*'|[^"'<>])*)?)\/?>/g;
  for (const match of source.matchAll(pattern)) {
    tags.push({
      name: match[1].toLowerCase(),
      attributes: parseAttributes(match[2] ?? ''),
      index: match.index,
      end: match.index + match[0].length,
      location: locationAt(source, match.index, match[0]),
    });
  }
  return tags;
}

function item(
  values: Pick<
    ReportItem,
    | 'ruleId'
    | 'classification'
    | 'certainty'
    | 'severity'
    | 'evidence'
    | 'message'
    | 'remediation'
    | 'verification'
  > & { wcag?: string[]; location?: SourceLocation | null },
): ReportItem {
  return { wcag: [], location: null, ...values };
}

function strippedText(fragment: string): string {
  return fragment
    .replace(/<\/?[a-zA-Z](?:"[^"]*"|'[^']*'|[^"'<>])*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface ElementRange {
  tag: TagToken;
  /** Offset where the element's content stops, at its closing tag. */
  contentEnd: number;
  /** Offset just past the closing tag. */
  end: number;
}

/**
 * Each element of one name, from its opening tag to the next closing tag of
 * that name or the next opening tag of that name, whichever comes first.
 * Ranges never overlap, so the work stays linear in the size of the source
 * however many openers are left unclosed.
 */
function elementsNamed(source: string, tags: TagToken[], name: string): ElementRange[] {
  const closing = new RegExp(`</${name}\\s*>`, 'gi');
  const openers = tags.filter((tag) => tag.name === name);
  const elements: ElementRange[] = [];
  let close = closing.exec(source);
  openers.forEach((tag, position) => {
    while (close && close.index < tag.end) close = closing.exec(source);
    if (!close) return;
    const next = openers[position + 1];
    if (next && next.index < close.index) {
      elements.push({ tag, contentEnd: next.index, end: next.index });
    } else {
      elements.push({ tag, contentEnd: close.index, end: close.index + close[0].length });
    }
  });
  return elements;
}

/** The tags that start between two offsets. Tags are in source order. */
function tagsBetween(tags: TagToken[], start: number, end: number): TagToken[] {
  let low = 0;
  let high = tags.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (tags[middle].index < start) low = middle + 1;
    else high = middle;
  }
  let stop = low;
  while (stop < tags.length && tags[stop].index < end) stop += 1;
  return tags.slice(low, stop);
}

/** The text alternatives of images and labelled elements between two offsets. */
function alternativesIn(tags: TagToken[], start: number, end: number): string {
  return tagsBetween(tags, start, end)
    .map((tag) => tag.attributes['aria-label']?.trim() || tag.attributes.alt?.trim() || '')
    .join(' ')
    .trim();
}

const ID_REFERENCE_ATTRIBUTES = [
  'for',
  'headers',
  'aria-labelledby',
  'aria-describedby',
  'aria-controls',
  'aria-owns',
  'aria-details',
  'aria-errormessage',
  'aria-activedescendant',
];

const LABELABLE = ['input', 'select', 'textarea', 'button', 'meter', 'output', 'progress'];

function manualBaseline(): ReportItem[] {
  return [
    item({
      ruleId: 'color-only-communication',
      classification: 'normative',
      certainty: 'manual',
      severity: 'info',
      evidence: 'human',
      message:
        'Confirm that color is not the only way information, status, or required action is conveyed.',
      wcag: ['1.4.1'],
      remediation:
        'Pair color with text, shape, pattern, position, or another programmatically available cue.',
      verification: 'Review each state visually and with color or custom styles disabled.',
    }),
    item({
      ruleId: 'contrast-rendered',
      classification: 'normative',
      certainty: 'manual',
      severity: 'info',
      evidence: 'runtime',
      message:
        'Measure rendered foreground and background colors, including states, images, gradients, and transparency.',
      wcag: ['1.4.3', '1.4.11'],
      remediation:
        'Adjust rendered colors that do not meet the applicable text or non-text threshold.',
      verification: 'Measure computed colors in the browser and inspect every interactive state.',
    }),
    item({
      ruleId: 'landmark-structure',
      classification: 'normative',
      certainty: 'manual',
      severity: 'info',
      evidence: 'runtime',
      message:
        'Review the rendered landmark structure, including nesting, repeated landmark labels, and content outside landmarks.',
      wcag: ['1.3.1', '2.4.1'],
      remediation:
        'Use native landmark elements and label repeated landmarks of the same type when their purposes differ.',
      verification:
        'Inspect the accessibility tree and navigate the page with a screen reader landmark list.',
    }),
  ];
}

function cviChecks(): ReportItem[] {
  const shared = {
    classification: 'supplemental' as const,
    certainty: 'manual' as const,
    severity: 'info' as const,
    evidence: 'human' as const,
    wcag: [] as string[],
    location: null,
  };
  return [
    item({
      ...shared,
      ruleId: 'cvi-individual-profile',
      message:
        'Review the experience against the person’s individual CVI profile and preferred presentation.',
      remediation: 'Make presentation, contrast, spacing, field complexity, and pacing adjustable.',
      verification:
        'Evaluate with the person or a qualified specialist; no universal palette or ratio establishes CVI access.',
    }),
    item({
      ...shared,
      ruleId: 'cvi-visual-complexity',
      message: 'Review clutter, crowding, background complexity, and competing visual targets.',
      remediation: 'Reduce simultaneous visual demands and allow isolation of the current task.',
      verification:
        'Observe target recognition across realistic screens, not isolated components only.',
    }),
    item({
      ...shared,
      ruleId: 'cvi-fatigue-motion',
      message:
        'Review visual fatigue, latency, motion, and the time needed to find and interpret targets.',
      remediation: 'Provide pauses, stable layouts, reduced motion, and enough processing time.',
      verification: 'Test over a representative session with the person’s preferred pacing.',
    }),
    item({
      ...shared,
      ruleId: 'cvi-multisensory-alternatives',
      message:
        'Confirm that important information has usable nonvisual or multisensory alternatives.',
      remediation:
        'Provide meaningful speech, sound, touch, or text alternatives chosen with the person.',
      verification: 'Complete key tasks using the person’s preferred combination of senses.',
    }),
  ];
}

function switchChecks(): ReportItem[] {
  const shared = {
    classification: 'supplemental' as const,
    certainty: 'manual' as const,
    severity: 'info' as const,
    evidence: 'human' as const,
    wcag: [] as string[],
    location: null,
  };
  return [
    item({
      ...shared,
      ruleId: 'switch-control-verification',
      message: 'Complete the primary flow with the operating system’s Switch Control.',
      remediation:
        'Use native semantics, predictable focus order, and visible focus; remove unreachable controls.',
      verification:
        'Navigate, activate, dismiss, recover from errors, and complete the task using switch input only.',
    }),
    item({
      ...shared,
      ruleId: 'switch-timing-preferences',
      message:
        'Confirm scan speed, dwell, repeat filtering, and time limits can match the person’s needs.',
      remediation: 'Expose timing choices and avoid a universal dwell or repeat interval.',
      verification: 'Test slow and fast settings with the person’s switch configuration.',
    }),
    item({
      ...shared,
      ruleId: 'switch-simple-action',
      message:
        'Confirm complex pointer gestures have a single-switch or simple-action alternative.',
      wcag: ['2.5.1', '2.5.7'],
      remediation: 'Add controls for drag, path, multipoint, and pointer-only actions.',
      verification:
        'Complete every pointer-driven action using focus and a single activation command.',
    }),
  ];
}

/** Scan HTML source without claiming browser, assistive-technology, or human verification. */
export function scanSource(html: string, options: ScanOptions): AccessibilityReport {
  const source = maskNonMarkup(html);
  const tags = tagsIn(source);
  const findings: ReportItem[] = [];
  const manualChecks = manualBaseline();

  const root = tags.find((tag) => tag.name === 'html');
  if (!root?.attributes.lang?.trim()) {
    findings.push(
      item({
        ruleId: 'document-language',
        classification: 'normative',
        certainty: 'detected',
        severity: 'error',
        evidence: 'source',
        message: 'The document does not declare a default language.',
        wcag: ['3.1.1'],
        location: root?.location ?? { line: 1, column: 1 },
        remediation: 'Add a valid lang attribute to the html element.',
        verification:
          'Inspect the accessibility tree and confirm language changes are also marked.',
      }),
    );
  }

  const allIds = new Set(tags.map((tag) => tag.attributes.id).filter(Boolean));
  const referencedIds = new Set(
    tags.flatMap((tag) =>
      ID_REFERENCE_ATTRIBUTES.flatMap((name) => tag.attributes[name]?.split(/\s+/) ?? []),
    ),
  );
  /** A name from aria-label, an aria-labelledby that points at something, or title. */
  const namedByAttribute = (attributes: Record<string, string>): boolean =>
    Boolean(
      attributes['aria-label']?.trim() ||
      attributes['aria-labelledby']?.split(/\s+/).some((id) => allIds.has(id)) ||
      attributes.title?.trim(),
    );

  const ids = new Map<string, TagToken>();
  for (const tag of tags) {
    const id = tag.attributes.id;
    if (!id) continue;
    const first = ids.get(id);
    if (first) {
      // A repeated id breaks a name or relationship only when something refers to it.
      const referenced = referencedIds.has(id);
      findings.push(
        item({
          ruleId: 'duplicate-id',
          classification: referenced ? 'normative' : 'advisory',
          certainty: 'detected',
          severity: referenced ? 'error' : 'warning',
          evidence: 'source',
          message: `The id ${JSON.stringify(id)} is used more than once.`,
          wcag: referenced ? ['1.3.1', '4.1.2'] : [],
          location: tag.location,
          remediation: 'Give each relationship target a unique id and update its references.',
          verification: `Confirm every reference to ${JSON.stringify(id)} resolves to one intended element.`,
        }),
      );
    } else {
      ids.set(id, tag);
    }
  }

  for (const tag of tags) {
    const { name, attributes } = tag;
    const kind =
      name === 'img'
        ? 'image'
        : name === 'input' && attributes.type?.toLowerCase() === 'image'
          ? 'image button'
          : name === 'area' && Object.hasOwn(attributes, 'href')
            ? 'image map area'
            : null;
    if (!kind) continue;
    if (!Object.hasOwn(attributes, 'alt')) {
      if (namedByAttribute(attributes)) continue;
      const hidden =
        ['none', 'presentation'].includes(attributes.role?.toLowerCase()) ||
        attributes['aria-hidden']?.toLowerCase() === 'true';
      if (name === 'img' && hidden) continue;
      findings.push(
        item({
          ruleId: 'image-alt-missing',
          classification: 'normative',
          certainty: 'detected',
          severity: 'error',
          evidence: 'source',
          message:
            kind === 'image'
              ? 'An image has no alt attribute.'
              : `An ${kind} has no alt attribute or other text alternative.`,
          wcag: ['1.1.1'],
          location: tag.location,
          remediation:
            'Add contextual alternative text, or alt="" when the image is intentionally decorative.',
          verification:
            'Review the image in context and confirm the accessible name communicates its purpose.',
        }),
      );
    } else if (name === 'img' && attributes.alt.trim() === '') {
      manualChecks.push(
        item({
          ruleId: 'image-alt-empty-context',
          classification: 'normative',
          certainty: 'manual',
          severity: 'info',
          evidence: 'human',
          message:
            'An image uses empty alternative text; that can be correct only when its content is redundant or decorative.',
          wcag: ['1.1.1'],
          location: tag.location,
          remediation:
            'Keep alt="" for decorative images; otherwise provide concise contextual alternative text.',
          verification: 'Review adjacent content and the task with images unavailable.',
        }),
      );
    }
  }

  const isLabelable = (tag: TagToken): boolean =>
    LABELABLE.includes(tag.name) &&
    !(tag.name === 'input' && tag.attributes.type?.toLowerCase() === 'hidden');
  const labelFors = new Set<string>();
  const wrappedControls = new Set<number>();
  for (const label of elementsNamed(source, tags, 'label')) {
    // Option text and a textarea's own value are not label text.
    const content = blankSpans(
      source.slice(label.tag.end, label.contentEnd),
      ['select', 'textarea'],
      false,
    );
    // An empty label gives the control no name.
    if (!strippedText(content) && !alternativesIn(tags, label.tag.end, label.contentEnd)) continue;
    if (label.tag.attributes.for) {
      labelFors.add(label.tag.attributes.for);
    } else {
      // Without a for attribute, a label names the first control inside it.
      const first = tagsBetween(tags, label.tag.end, label.contentEnd).find(isLabelable);
      if (first) wrappedControls.add(first.index);
    }
  }
  for (const tag of tags.filter((candidate) =>
    ['input', 'select', 'textarea'].includes(candidate.name),
  )) {
    const type = (tag.attributes.type || 'text').toLowerCase();
    if (['hidden', 'button', 'submit', 'reset', 'image'].includes(type)) continue;
    const named =
      (tag.attributes.id && labelFors.has(tag.attributes.id)) ||
      wrappedControls.has(tag.index) ||
      namedByAttribute(tag.attributes);
    if (!named) {
      findings.push(
        item({
          ruleId: 'form-label',
          classification: 'normative',
          certainty: 'potential',
          severity: 'error',
          evidence: 'source',
          message: 'A form control has no source-visible label or accessible-name reference.',
          wcag: ['1.3.1', '3.3.2', '4.1.2'],
          location: tag.location,
          remediation:
            'Associate a visible label with the control and preserve its accessible name.',
          verification:
            'Inspect the computed accessible name; account for labels created at runtime.',
        }),
      );
    }
  }

  for (const tag of tags) {
    const tabindex = tag.attributes.tabindex;
    if (tabindex !== undefined && Number.parseInt(tabindex, 10) > 0) {
      findings.push(
        item({
          ruleId: 'focus-positive-tabindex',
          classification: 'normative',
          certainty: 'potential',
          severity: 'warning',
          evidence: 'source',
          message: 'A positive tabindex can create a focus order that diverges from reading order.',
          wcag: ['2.4.3'],
          location: tag.location,
          remediation:
            'Use DOM order and tabindex="0" or native focusability instead of a positive value.',
          verification: 'Traverse the complete flow with Tab, Shift+Tab, and Switch Control.',
        }),
      );
    }
  }

  let previousHeading = 0;
  for (const tag of tags.filter((candidate) => /^h[1-6]$/.test(candidate.name))) {
    const level = Number(tag.name[1]);
    if (previousHeading && level > previousHeading + 1) {
      findings.push(
        item({
          ruleId: 'heading-order',
          classification: 'advisory',
          certainty: 'potential',
          severity: 'warning',
          evidence: 'source',
          message: `Heading level jumps from h${previousHeading} to h${level}.`,
          wcag: ['1.3.1', '2.4.6'],
          location: tag.location,
          remediation:
            'Use heading levels that reflect the content hierarchy without skipping a parent level.',
          verification:
            'Review the heading outline and confirm it matches the information structure.',
        }),
      );
    }
    previousHeading = level;
  }

  for (const link of elementsNamed(source, tags, 'a')) {
    const { attributes } = link.tag;
    if (attributes['aria-labelledby']?.split(/\s+/).some((id) => allIds.has(id))) continue;
    const name =
      attributes['aria-label']?.trim() ||
      strippedText(source.slice(link.tag.end, link.contentEnd)) ||
      alternativesIn(tags, link.tag.end, link.contentEnd) ||
      attributes.title?.trim() ||
      '';
    if (!name || /^(click here|read more|learn more|more)$/i.test(name)) {
      findings.push(
        item({
          ruleId: 'link-purpose',
          classification: 'normative',
          certainty: 'potential',
          severity: 'warning',
          evidence: 'source',
          message: 'A link has empty or generic source-visible text.',
          wcag: ['2.4.4'],
          location: locationAt(
            source,
            link.tag.index,
            source.slice(link.tag.index, link.tag.index + 120),
          ),
          remediation: 'Write link text that identifies the destination or action in context.',
          verification: 'Review the computed accessible name and a links-only list.',
        }),
      );
    }
  }

  for (const table of elementsNamed(source, tags, 'table')) {
    const inside = tagsBetween(tags, table.tag.end, table.contentEnd).some(
      (tag) => tag.name === 'th',
    );
    if (!inside) {
      manualChecks.push(
        item({
          ruleId: 'table-headers-context',
          classification: 'normative',
          certainty: 'manual',
          severity: 'info',
          evidence: 'human',
          message:
            'A table has no source-visible header cells; determine whether it presents data or is only layout.',
          wcag: ['1.3.1'],
          location: locationAt(
            source,
            table.tag.index,
            source.slice(table.tag.index, Math.min(table.end, table.tag.index + 120)),
          ),
          remediation:
            'For data tables, add correctly scoped headers and a useful caption when needed.',
          verification: 'Navigate the table by row and column with a screen reader.',
        }),
      );
    }
  }

  for (const tag of tags) {
    const interactive =
      ['button', 'input', 'select', 'textarea'].includes(tag.name) ||
      (tag.name === 'a' && Boolean(tag.attributes.href)) ||
      Boolean(tag.attributes.role?.match(/^(button|link|checkbox|radio|switch|tab|menuitem)$/));
    if (!interactive) continue;
    const style = tag.attributes.style ?? '';
    const width = /(?:^|;)\s*width\s*:\s*([\d.]+)px/i.exec(style)?.[1];
    const height = /(?:^|;)\s*height\s*:\s*([\d.]+)px/i.exec(style)?.[1];
    if ((width && Number(width) < 24) || (height && Number(height) < 24)) {
      manualChecks.push(
        item({
          ruleId: 'target-size-spacing',
          classification: 'normative',
          certainty: 'manual',
          severity: 'info',
          evidence: 'runtime',
          message:
            'A source dimension is below 24 CSS pixels; rendered size, spacing, and WCAG exceptions still require review.',
          wcag: ['2.5.8'],
          location: tag.location,
          remediation:
            'Increase the rendered target or provide sufficient spacing or an applicable exception.',
          verification:
            'Measure rendered boxes and spacing at representative viewport sizes and zoom levels.',
        }),
      );
    }
  }

  for (const tag of tags) {
    const hasExecutableTiming =
      (['audio', 'video'].includes(tag.name) && Object.hasOwn(tag.attributes, 'autoplay')) ||
      (tag.name === 'meta' && tag.attributes['http-equiv']?.toLowerCase() === 'refresh');
    if (hasExecutableTiming) {
      manualChecks.push(
        item({
          ruleId: 'timing-media-control',
          classification: 'normative',
          certainty: 'manual',
          severity: 'info',
          evidence: 'runtime',
          message:
            'Source markup configures automatic media or refresh behavior that needs runtime timing review.',
          wcag: ['2.2.1', '2.2.2'],
          location: tag.location,
          remediation: 'Provide pause, stop, hide, disable, or adjustment controls as applicable.',
          verification:
            'Exercise the behavior in the browser and evaluate the complete timing policy.',
        }),
      );
    }
  }

  if (options.profile === 'cvi' || options.profile === 'all') manualChecks.push(...cviChecks());
  if (options.profile === 'switch' || options.profile === 'all') {
    manualChecks.push(...switchChecks());
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    producer: {
      name: 'accessibility-devkit',
      version: RUNTIME_VERSION,
      runtime: options.runtime ?? 'node',
    },
    target: { kind: 'file', value: options.target },
    summary: summarize(findings, manualChecks),
    findings,
    manualChecks,
  };
}
