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
  /** The source is part of a page, so rules about the whole document are skipped. */
  fragment?: boolean;
  runtime?: 'node' | 'python';
}

interface TagToken {
  name: string;
  attributes: Record<string, string>;
  index: number;
  location: SourceLocation;
  parent?: TagToken;
  closeEnd: number;
  hidden: boolean;
  ariaHidden: boolean;
  inert: boolean;
  text: string;
  allText: boolean;
  alternatives: string;
  allAlternatives: boolean;
  labelText: boolean;
  labelAlternatives: boolean;
  firstControl?: TagToken;
  hasHeader: boolean;
}

// Line starts for the source being scanned, computed once. Counting newlines
// from the top for every tag made a large page take seconds. Characters outside
// the Basic Multilingual Plane take two string positions here and one in
// Python, so their positions are kept as well and columns count characters.
let lineIndex: { source: string; starts: number[]; pairs: number[] } = {
  source: '',
  starts: [0],
  pairs: [],
};

function indexLines(source: string): typeof lineIndex {
  if (lineIndex.source !== source) {
    const starts = [0];
    for (const match of source.matchAll(/\r\n|[\r\n]/g)) {
      starts.push(match.index + match[0].length);
    }
    const pairs = Array.from(
      source.matchAll(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g),
      (match) => match.index,
    );
    lineIndex = { source, starts, pairs };
  }
  return lineIndex;
}

/** How many of the sorted values are below the limit. */
function countBelow(values: number[], limit: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle] < limit) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The first characters of a string, never splitting one that takes two positions. */
function firstCharacters(text: string, count: number): string {
  return Array.from(text.slice(0, count * 2))
    .slice(0, count)
    .join('');
}

function locationAt(source: string, index: number, excerpt: string): SourceLocation {
  const { starts, pairs } = indexLines(source);
  const line = countBelow(starts, index + 1) - 1;
  const start = starts[line];
  return {
    line: line + 1,
    column: index - start + 1 - (countBelow(pairs, index) - countBelow(pairs, start)),
    excerpt: firstCharacters(excerpt.replace(/\s+/g, ' ').trim(), 160),
  };
}

function parseAttributes(raw: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const pattern =
    /([^\t\n\f\r =/>]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r >]+)))?/g;
  for (const match of raw.matchAll(pattern)) {
    const name = match[1].toLowerCase();
    if (!Object.hasOwn(attributes, name)) {
      attributes[name] = decodeReferences(match[2] ?? match[3] ?? match[4] ?? '');
    }
  }
  return attributes;
}

/** Keep the same small character-reference vocabulary in both runtimes. */
function decodeReferences(value: string): string {
  const named: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: '\u00a0',
  };
  return value.replace(
    /&(#(?:[xX][0-9a-fA-F]+|[0-9]+)|amp|lt|gt|quot|apos|nbsp);/g,
    (_, reference: string) => {
      if (reference[0] !== '#') return named[reference];
      const hex = reference[1].toLowerCase() === 'x';
      const code = Number.parseInt(reference.slice(hex ? 2 : 1), hex ? 16 : 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code)
        : '\ufffd';
    },
  );
}

// Only emptiness and a few short generic link names matter. Bounded summaries
// prevent deeply nested elements from copying the same text over and over.
function shortText(before: string, after: string): string {
  return firstCharacters(`${before} ${after}`.replace(/\s+/g, ' ').trim(), 32);
}

const VOID_ELEMENTS = new Set(
  'area base br col embed hr img input link meta param source track wbr frame'.split(' '),
);
const SEPARATE_ELEMENTS = new Set('a label button table h1 h2 h3 h4 h5 h6'.split(' '));
const CLOSES_PARAGRAPH = new Set(
  'address article aside blockquote details div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre section table ul'.split(
    ' ',
  ),
);
const HTML_SPACE = /[\t\n\f\r ]/;
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title']);

function isLabelable(tag: TagToken): boolean {
  return (
    LABELABLE.includes(tag.name) &&
    !(tag.name === 'input' && tag.attributes.type?.toLowerCase() === 'hidden')
  );
}

/**
 * Read each tag once, including its quoted values, before recognizing raw text.
 * Stack positions are indexed by name; unmatched closing tags never search the
 * whole stack. Text summaries are folded into the parent once when a tag ends.
 */
function tagsIn(source: string): TagToken[] {
  const tags: TagToken[] = [];
  const stack: TagToken[] = [];
  const positions = new Map<string, number[]>();
  const opener = /<([/]?)([a-zA-Z][^\t\n\f\r />]*)/y;
  const closers = new Map(
    Array.from(RAW_TEXT, (name) => [name, new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, 'gi')]),
  );
  const addText = (text: string, references = true): void => {
    const tag = stack.at(-1);
    if (!tag || tag.inert) return;
    const decoded = (references ? decodeReferences(text) : text).replace(/\s+/g, ' ').trim();
    tag.text = shortText(tag.text, decoded);
    tag.allText ||= Boolean(decoded);
    tag.labelText ||= Boolean(decoded);
  };
  const finish = (end: number, closed: boolean): void => {
    const tag = stack.pop()!;
    positions.get(tag.name)!.pop();
    tag.closeEnd = end;
    const parent = tag.parent;
    if (!parent || tag.inert || tag.name === 'script' || tag.name === 'style') return;
    const ownAlternative = tag.attributes['aria-label']?.trim() || tag.attributes.alt?.trim() || '';
    parent.allText ||= tag.allText;
    parent.allAlternatives ||= Boolean(ownAlternative) || tag.allAlternatives;
    const excluded =
      Object.hasOwn(tag.attributes, 'hidden') ||
      tag.attributes['aria-hidden']?.toLowerCase() === 'true';
    if (!excluded) {
      parent.text = shortText(parent.text, tag.text);
      parent.alternatives = shortText(
        parent.alternatives,
        shortText(ownAlternative, tag.alternatives),
      );
      // Option text and a textarea's own value are not label text.
      const value = closed && ['select', 'textarea'].includes(tag.name);
      parent.labelText ||= !value && tag.labelText;
      parent.labelAlternatives ||= Boolean(ownAlternative) || (!value && tag.labelAlternatives);
    }
    parent.firstControl ??= isLabelable(tag) ? tag : tag.firstControl;
    parent.hasHeader ||= tag.name === 'th' || tag.hasHeader;
  };
  const closeTag = (name: string, end: number, closed: boolean): void => {
    const position = positions.get(name)?.at(-1);
    // Template contents cannot close elements outside their own fragment.
    const boundary = positions.get('template')?.at(-1) ?? 0;
    if (position !== undefined && position >= boundary) {
      while (stack.length > position) finish(end, closed && stack.length === position + 1);
    }
  };
  let cursor = 0;
  while (cursor < source.length) {
    const start = source.indexOf('<', cursor);
    if (start < 0) {
      addText(source.slice(cursor));
      break;
    }
    addText(source.slice(cursor, start));
    if (source.startsWith('<!--', start)) {
      const close = source.indexOf('-->', start + 4);
      cursor = close < 0 ? source.length : close + 3;
      continue;
    }
    if (source.startsWith('<![CDATA[', start)) {
      const foreign = Boolean(positions.get('svg')?.length || positions.get('math')?.length);
      const close = source.indexOf(foreign ? ']]>' : '>', start + 9);
      if (foreign) addText(source.slice(start + 9, close < 0 ? source.length : close), false);
      cursor = close < 0 ? source.length : close + (foreign ? 3 : 1);
      continue;
    }
    opener.lastIndex = start;
    const match = opener.exec(source);
    if (!match) {
      addText('<');
      cursor = start + 1;
      continue;
    }
    let end = opener.lastIndex;
    let quote = '';
    let valueState = 'attribute';
    while (end < source.length) {
      const character = source[end];
      if (quote) {
        if (character === quote) {
          quote = '';
          valueState = 'attribute';
        }
      } else if (character === '>' || character === '<') break;
      else if (valueState === 'before-value') {
        if (!HTML_SPACE.test(character)) {
          if (character === '"' || character === "'") quote = character;
          else valueState = 'unquoted';
        }
      } else if (HTML_SPACE.test(character)) valueState = 'attribute';
      else if (character === '=' && valueState !== 'unquoted') valueState = 'before-value';
      end += 1;
    }
    if (source[end] !== '>') {
      addText(source.slice(start, end));
      cursor = end;
      continue;
    }
    cursor = end + 1;
    const name = match[2].toLowerCase();
    if (match[1]) {
      closeTag(name, cursor, true);
      continue;
    }
    if (CLOSES_PARAGRAPH.has(name)) closeTag('p', start, false);
    if (SEPARATE_ELEMENTS.has(name)) closeTag(name, start, false);
    const attributes = parseAttributes(source.slice(opener.lastIndex, end).replace(/\/$/, ''));
    const parent = stack.at(-1);
    const tag: TagToken = {
      name,
      attributes,
      index: start,
      location: locationAt(source, start, source.slice(start, cursor)),
      parent,
      closeEnd: cursor,
      hidden: Boolean(parent?.hidden || Object.hasOwn(attributes, 'hidden')),
      ariaHidden: Boolean(
        parent?.ariaHidden || attributes['aria-hidden']?.toLowerCase() === 'true',
      ),
      inert: Boolean(parent?.inert || name === 'template'),
      text: '',
      allText: false,
      alternatives: '',
      allAlternatives: false,
      labelText: false,
      labelAlternatives: false,
      hasHeader: false,
    };
    const raw = RAW_TEXT.has(name);
    if (!tag.inert && name !== 'script' && name !== 'style') tags.push(tag);
    const namedPositions = positions.get(name) ?? [];
    positions.set(name, namedPositions);
    namedPositions.push(stack.length);
    stack.push(tag);
    if (raw) {
      const closer = closers.get(name)!;
      closer.lastIndex = cursor;
      const close = closer.exec(source);
      const closeEnd = close ? source.indexOf('>', closer.lastIndex) : -1;
      const contentEnd = close && closeEnd >= 0 ? close.index : source.length;
      if (name === 'title' || name === 'textarea') addText(source.slice(cursor, contentEnd));
      cursor = closeEnd >= 0 ? closeEnd + 1 : source.length;
      finish(cursor, closeEnd >= 0);
    } else if (VOID_ELEMENTS.has(name)) {
      finish(cursor, true);
    }
  }
  while (stack.length) finish(source.length, false);
  return tags;
}

/**
 * Collect reference-target content without following aria-labelledby. Descendant
 * alternatives are folded into ancestors once. Hidden targets retain their text.
 */
function referenceNames(tags: TagToken[]): Set<TagToken> {
  const named = new Set<TagToken>();
  const dependents = new Map<TagToken, TagToken[]>();
  const queue: TagToken[] = [];
  const depend = (target: TagToken, tag: TagToken): void => {
    const list = dependents.get(target) ?? [];
    list.push(tag);
    dependents.set(target, list);
  };
  for (const tag of tags) {
    const attrs = tag.attributes;
    if (
      attrs['aria-label']?.trim() ||
      attrs.alt?.trim() ||
      attrs.title?.trim() ||
      (tag.hidden || tag.ariaHidden
        ? tag.allText || tag.allAlternatives
        : tag.text || tag.alternatives)
    ) {
      named.add(tag);
      queue.push(tag);
    }
    if (
      tag.parent &&
      (tag.parent.hidden || tag.parent.ariaHidden || (!tag.hidden && !tag.ariaHidden))
    ) {
      depend(tag, tag.parent);
    }
  }
  for (let at = 0; at < queue.length; at += 1) {
    for (const tag of dependents.get(queue[at]) ?? []) {
      if (named.has(tag)) continue;
      named.add(tag);
      queue.push(tag);
    }
  }
  return named;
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
  // Keep field order identical so serialized reports can be compared directly.
  return {
    ruleId: values.ruleId,
    classification: values.classification,
    certainty: values.certainty,
    severity: values.severity,
    evidence: values.evidence,
    message: values.message,
    wcag: values.wcag ?? [],
    location: values.location ?? null,
    remediation: values.remediation,
    verification: values.verification,
  };
}

function elementsNamed(tags: TagToken[], name: string): TagToken[] {
  return tags.filter((tag) => tag.name === name);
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

// Roles an author may use: WAI-ARIA 1.2, plus the roles added in the 1.3
// draft. Abstract roles are left out because authors must not use them.
// Digital publishing (doc-*) and graphics (graphics-*) roles are matched by prefix.
const ARIA_ROLES = new Set(
  `alert alertdialog application article banner blockquote button caption cell checkbox code
  columnheader combobox comment complementary contentinfo definition deletion dialog directory
  document emphasis feed figure form generic grid gridcell group heading image img insertion link
  list listbox listitem log main mark marquee math menu menubar menuitem menuitemcheckbox
  menuitemradio meter navigation none note option paragraph presentation progressbar radio
  radiogroup region row rowgroup rowheader scrollbar search searchbox sectionfooter sectionheader
  separator slider spinbutton status strong subscript suggestion superscript switch tab table
  tablist tabpanel term textbox time timer toolbar tooltip tree treegrid treeitem`.split(/\s+/),
);

/** A value a template engine fills in later cannot be judged from source. */
const isTemplated = (value: string): boolean => /[{}<>$%]/.test(value);

const GRANDFATHERED_LANGUAGES = new Set(
  `art-lojban cel-gaulish en-gb-oed i-ami i-bnn i-default
  i-enochian i-hak i-klingon i-lux i-mingo i-navajo i-pwn i-tao i-tay i-tsu no-bok no-nyn
  sgn-be-fr sgn-be-nl sgn-ch-de zh-guoyu zh-hakka zh-min zh-min-nan zh-xiang`.split(/\s+/),
);

function validLanguage(value: string): boolean {
  if (GRANDFATHERED_LANGUAGES.has(value.toLowerCase())) return true;
  if (!/^[a-z]{2,3}(-[a-z0-9]{1,8})*$/i.test(value)) return false;
  const parts = value.toLowerCase().split('-');
  for (let at = 1; at < parts.length; at += 1) {
    if (parts[at].length !== 1) continue;
    if (parts[at] === 'x') return at + 1 < parts.length;
    if (!parts[at + 1] || parts[at + 1].length < 2) return false;
  }
  return true;
}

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
  const source = html;
  const tags = tagsIn(source);
  const findings: ReportItem[] = [];
  const manualChecks = manualBaseline();

  const root = tags.find((tag) => tag.name === 'html');
  const lang = root?.attributes.lang?.trim() ?? '';
  if (options.fragment) {
    // A fragment has no document element to carry a language or title.
  } else if (lang && !isTemplated(lang) && !validLanguage(lang)) {
    findings.push(
      item({
        ruleId: 'document-language-invalid',
        classification: 'normative',
        certainty: 'detected',
        severity: 'error',
        evidence: 'source',
        message: `The document language ${JSON.stringify(lang)} is not a well-formed language tag.`,
        wcag: ['3.1.1'],
        location: root?.location ?? { line: 1, column: 1 },
        remediation: 'Use a BCP 47 language tag such as en, en-GB, or zh-Hant.',
        verification: 'Confirm a screen reader switches to the intended voice for the page.',
      }),
    );
  } else if (!lang) {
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

  if (!options.fragment) {
    const title = elementsNamed(tags, 'title')[0];
    if (!title || !title.text) {
      findings.push(
        item({
          ruleId: 'document-title',
          classification: 'normative',
          certainty: 'detected',
          severity: 'error',
          evidence: 'source',
          message: 'The document has no title.',
          wcag: ['2.4.2'],
          location: title?.location ?? root?.location ?? { line: 1, column: 1 },
          remediation: 'Add a title element that names the page and, where useful, the site.',
          verification: 'Confirm the title identifies the page in a tab list and a history list.',
        }),
      );
    }
  }

  const referencedIds = new Set(
    tags.flatMap((tag) =>
      ID_REFERENCE_ATTRIBUTES.flatMap((name) => tag.attributes[name]?.split(/\s+/) ?? []),
    ),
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

  const names = referenceNames(tags);
  const labelledBy = (attributes: Record<string, string>): boolean =>
    attributes['aria-labelledby']?.split(/\s+/).some((id) => {
      const target = ids.get(id);
      return target !== undefined && names.has(target);
    }) ?? false;
  const namedByAttribute = (attributes: Record<string, string>): boolean =>
    Boolean(attributes['aria-label']?.trim() || labelledBy(attributes) || attributes.title?.trim());
  const exposedTags = tags.filter((tag) => !tag.hidden);

  for (const tag of exposedTags) {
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
    if (!Object.hasOwn(attributes, 'alt') || (name !== 'img' && !attributes.alt.trim())) {
      if (namedByAttribute(attributes)) continue;
      const hidden =
        ['none', 'presentation'].includes(attributes.role?.toLowerCase()) || tag.ariaHidden;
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

  const labelFors = new Set<string>();
  const wrappedControls = new Set<number>();
  for (const label of elementsNamed(tags, 'label')) {
    if (!label.labelText && !label.labelAlternatives) continue;
    if (label.attributes.for) {
      labelFors.add(label.attributes.for);
    } else if (label.firstControl) {
      // Without a for attribute, a label names the first control inside it.
      wrappedControls.add(label.firstControl.index);
    }
  }
  const namedByLabel = (tag: TagToken): boolean =>
    Boolean(
      (tag.attributes.id && labelFors.has(tag.attributes.id)) || wrappedControls.has(tag.index),
    );
  for (const tag of exposedTags.filter((candidate) =>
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

  for (const tag of exposedTags) {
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
  for (const tag of exposedTags.filter((candidate) => /^h[1-6]$/.test(candidate.name))) {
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

  for (const link of elementsNamed(exposedTags, 'a')) {
    const { attributes } = link;
    // Without href an anchor is a placeholder or a named target, not a link.
    if (!Object.hasOwn(attributes, 'href')) continue;
    if (labelledBy(attributes)) continue;
    const name =
      attributes['aria-label']?.trim() ||
      link.text ||
      link.alternatives ||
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
            link.index,
            firstCharacters(source.slice(link.index, link.index + 240), 120),
          ),
          remediation: 'Write link text that identifies the destination or action in context.',
          verification: 'Review the computed accessible name and a links-only list.',
        }),
      );
    }
  }

  for (const button of elementsNamed(exposedTags, 'button')) {
    const { attributes } = button;
    const name =
      namedByAttribute(attributes) || namedByLabel(button) || button.text || button.alternatives;
    if (!name) {
      findings.push(
        item({
          ruleId: 'button-name',
          classification: 'normative',
          certainty: 'potential',
          severity: 'error',
          evidence: 'source',
          message: 'A button has no source-visible text or accessible name.',
          wcag: ['4.1.2'],
          location: button.location,
          remediation: 'Give the button visible text, or an aria-label when it shows only an icon.',
          verification: 'Review the computed accessible name and activate the button by voice.',
        }),
      );
    }
  }

  for (const tag of exposedTags) {
    const { name, attributes } = tag;

    if (
      name === 'input' &&
      attributes.type?.toLowerCase() === 'button' &&
      !attributes.value?.trim() &&
      !namedByAttribute(attributes) &&
      !namedByLabel(tag)
    ) {
      findings.push(
        item({
          ruleId: 'button-name',
          classification: 'normative',
          certainty: 'potential',
          severity: 'error',
          evidence: 'source',
          message: 'A button has no source-visible text or accessible name.',
          wcag: ['4.1.2'],
          location: tag.location,
          remediation: 'Give the input a value, or an aria-label when it shows only an icon.',
          verification: 'Review the computed accessible name and activate the button by voice.',
        }),
      );
    }

    if (
      (name === 'iframe' || name === 'frame') &&
      !namedByAttribute(attributes) &&
      attributes['aria-hidden'] !== 'true' &&
      !Object.hasOwn(attributes, 'hidden')
    ) {
      findings.push(
        item({
          ruleId: 'frame-title',
          classification: 'normative',
          certainty: 'detected',
          severity: 'error',
          evidence: 'source',
          message: 'A frame has no title or other accessible name.',
          wcag: ['4.1.2'],
          location: tag.location,
          remediation: 'Add a title attribute that says what the frame contains.',
          verification: 'List the frames with a screen reader and confirm each can be told apart.',
        }),
      );
    }

    if (name === 'meta' && attributes.name?.toLowerCase() === 'viewport') {
      const content = attributes.content ?? '';
      const scalable = /user-scalable\s*=\s*([^,;\s]+)/i.exec(content)?.[1]?.toLowerCase();
      const maximum = Number(/maximum-scale\s*=\s*([\d.]+)/i.exec(content)?.[1] ?? Number.NaN);
      if (scalable === 'no' || scalable === '0' || maximum < 2) {
        findings.push(
          item({
            ruleId: 'meta-viewport',
            classification: 'normative',
            certainty: 'detected',
            severity: 'error',
            evidence: 'source',
            message: 'The viewport setting stops or limits pinch zoom.',
            wcag: ['1.4.4'],
            location: tag.location,
            remediation: 'Remove user-scalable=no and any maximum-scale below 2.',
            verification: 'Zoom the page to 200% on a phone and confirm nothing is lost.',
          }),
        );
      }
    }

    const role = attributes.role?.trim() ?? '';
    if (
      role &&
      !isTemplated(role) &&
      !role
        .toLowerCase()
        .split(/\s+/)
        .some((token) => ARIA_ROLES.has(token) || /^(doc|graphics)-[a-z]+$/.test(token))
    ) {
      findings.push(
        item({
          ruleId: 'aria-role-invalid',
          classification: 'normative',
          certainty: 'detected',
          severity: 'error',
          evidence: 'source',
          message: `The role ${JSON.stringify(role)} is not a role an author can use.`,
          wcag: ['4.1.2'],
          location: tag.location,
          remediation: 'Use a native element, or a role defined in WAI-ARIA.',
          verification: 'Inspect the accessibility tree and confirm the exposed role.',
        }),
      );
    }

    const tabindex = Number.parseInt(attributes.tabindex ?? '', 10);
    const focusable =
      tabindex >= 0 ||
      (Number.isNaN(tabindex) &&
        !Object.hasOwn(attributes, 'disabled') &&
        (['button', 'select', 'textarea'].includes(name) ||
          (name === 'input' && attributes.type?.toLowerCase() !== 'hidden') ||
          (name === 'a' && Object.hasOwn(attributes, 'href'))));
    if (focusable && tag.ariaHidden) {
      findings.push(
        item({
          ruleId: 'aria-hidden-focus',
          classification: 'normative',
          certainty: 'potential',
          severity: 'error',
          evidence: 'source',
          message: 'A focusable control is hidden from assistive technology with aria-hidden.',
          wcag: ['4.1.2'],
          location: tag.location,
          remediation:
            'Remove aria-hidden, or take the control out of the focus order while it is hidden.',
          verification: 'Tab through the page with a screen reader and confirm nothing is silent.',
        }),
      );
    }
  }

  for (const level of [1, 2, 3, 4, 5, 6]) {
    for (const heading of elementsNamed(exposedTags, `h${level}`)) {
      const name = namedByAttribute(heading.attributes) || heading.text || heading.alternatives;
      if (!name) {
        findings.push(
          item({
            ruleId: 'empty-heading',
            classification: 'advisory',
            certainty: 'potential',
            severity: 'warning',
            evidence: 'source',
            message: 'A heading has no source-visible text.',
            wcag: ['1.3.1', '2.4.6'],
            location: heading.location,
            remediation: 'Give the heading text, or remove the heading element.',
            verification: 'Review the heading list in a screen reader.',
          }),
        );
      }
    }
  }

  for (const table of elementsNamed(exposedTags, 'table')) {
    const inside = table.hasHeader;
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
            table.index,
            firstCharacters(source.slice(table.index, table.closeEnd), 120),
          ),
          remediation:
            'For data tables, add correctly scoped headers and a useful caption when needed.',
          verification: 'Navigate the table by row and column with a screen reader.',
        }),
      );
    }
  }

  for (const tag of exposedTags) {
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

  for (const tag of exposedTags) {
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
          // Sound that starts by itself is 1.4.2 and moving pictures 2.2.2; a
          // timed refresh is a time limit, 2.2.1.
          wcag: tag.name === 'meta' ? ['2.2.1'] : ['1.4.2', '2.2.2'],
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
