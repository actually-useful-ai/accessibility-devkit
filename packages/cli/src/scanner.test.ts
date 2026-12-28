import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { scanSource } from './scanner';

const fixturePath = fileURLToPath(
  new URL('../../../spec/fixtures/static-mixed.html', import.meta.url),
);
const source = readFileSync(fixturePath, 'utf8');

function ruleIds(items: Array<{ ruleId: string }>): string[] {
  return items.map((item) => item.ruleId);
}

describe('static scanning', () => {
  it('reports only source-supported findings and preserves manual checks', () => {
    const report = scanSource(source, { target: 'static-mixed.html' });

    expect(ruleIds(report.findings)).toEqual(
      expect.arrayContaining([
        'document-language',
        'duplicate-id',
        'focus-positive-tabindex',
        'form-label',
        'heading-order',
        'image-alt-missing',
      ]),
    );
    expect(ruleIds(report.manualChecks)).toEqual(
      expect.arrayContaining([
        'color-only-communication',
        'contrast-rendered',
        'image-alt-empty-context',
        'landmark-structure',
        'target-size-spacing',
      ]),
    );
    expect(report.summary).toEqual({
      errors: report.findings.filter((finding) => finding.severity === 'error').length,
      warnings: report.findings.filter((finding) => finding.severity === 'warning').length,
      info: report.findings.filter((finding) => finding.severity === 'info').length,
      findings: report.findings.length,
      manualChecks: report.manualChecks.length,
    });
  });

  it('does not turn structural or prose clues into violations', () => {
    const report = scanSource(source, { target: 'static-mixed.html' });
    const allRules = [...ruleIds(report.findings), ...ruleIds(report.manualChecks)];

    expect(allRules).not.toContain('duplicate-banner');
    expect(allRules).not.toContain('unnamed-section');
    expect(allRules).not.toContain('timing-autoplay');
  });

  it('adds honest CVI and switch review without inventing universal thresholds', () => {
    const report = scanSource(source, { target: 'static-mixed.html', profile: 'all' });
    const manual = ruleIds(report.manualChecks);

    expect(manual).toEqual(
      expect.arrayContaining([
        'cvi-individual-profile',
        'cvi-visual-complexity',
        'cvi-fatigue-motion',
        'cvi-multisensory-alternatives',
        'switch-control-verification',
        'switch-timing-preferences',
        'switch-simple-action',
      ]),
    );
    expect(JSON.stringify(report)).not.toMatch(/CVI.safe|10:1/i);
  });
});

describe('names and labels', () => {
  const page = (body: string): string => `<html lang="en"><body>${body}</body></html>`;
  const rules = (body: string): string[] =>
    ruleIds(scanSource(page(body), { target: 'page.html' }).findings);

  it('accepts a control wrapped in its label, but only the first one', () => {
    expect(rules('<label>Email <input name="email"></label>')).toEqual([]);
    expect(rules('<label>Country <select name="c"><option>US</option></select></label>')).toEqual(
      [],
    );
    expect(rules('<label>Name <input name="a"><input name="b"></label>')).toEqual(['form-label']);
    // Option text is the control's value, not a label.
    expect(rules('<label><select name="c"><option>US</option></select></label>')).toEqual([
      'form-label',
    ]);
  });

  it('does not count an empty label or a reference to nothing as a name', () => {
    expect(rules('<label for="q"></label><input id="q">')).toEqual(['form-label']);
    expect(rules('<input aria-labelledby="missing">')).toEqual(['form-label']);
    expect(rules('<span id="hint">Search</span><input aria-labelledby="hint">')).toEqual([]);
    expect(rules('<label for="q"><img src="s.png" alt="Search"></label><input id="q">')).toEqual(
      [],
    );
  });

  it('reports image buttons and image map areas without a text alternative', () => {
    expect(rules('<input type="image" src="go.png">')).toEqual(['image-alt-missing']);
    expect(rules('<area href="/a">')).toEqual(['image-alt-missing']);
    expect(rules('<input type="image" src="go.png" alt="Go"><area href="/a" alt="A">')).toEqual([]);
    expect(rules('<input type="image" src="go.png" aria-label="Go">')).toEqual([]);
  });

  it('does not report an image that is named or hidden another way', () => {
    for (const attribute of [
      'aria-label="Logo"',
      'title="Logo"',
      'role="presentation"',
      'role="none"',
      'aria-hidden="true"',
    ]) {
      expect(rules(`<img src="x.png" ${attribute}>`), attribute).toEqual([]);
    }
    expect(rules('<span id="n">Logo</span><img src="x.png" aria-labelledby="n">')).toEqual([]);
    expect(rules('<img src="x.png" aria-labelledby="missing">')).toEqual(['image-alt-missing']);
    expect(rules('<img src="x.png" aria-label=" ">')).toEqual(['image-alt-missing']);
  });

  it('reads quoted attribute values that contain angle brackets', () => {
    expect(rules('<img data-rule="a > b" src="x.png" alt="Chart">')).toEqual([]);
    expect(rules('<img data-rule="a < b" src="x.png">')).toEqual(['image-alt-missing']);
  });

  it('ignores comments, scripts and styles', () => {
    expect(rules('<!-- <img src="old.png"> --><p>Text</p>')).toEqual([]);
    expect(rules('<script>const t = \'<img src="x.png">\';</script>')).toEqual([]);
    expect(rules('<style>/* <input> */</style>')).toEqual([]);
    expect(rules('<!-- <label for="q">Search</label> --><input id="q">')).toEqual(['form-label']);

    const report = scanSource(page('<!--\n\n-->\n<img src="x.png">'), { target: 'page.html' });
    expect(report.findings[0].location).toMatchObject({ line: 4, column: 1 });
  });

  it('names a link from its image, aria-label or title', () => {
    expect(rules('<a href="/"><img src="logo.png" alt="Home"></a>')).toEqual([]);
    expect(rules('<a href="/p" aria-label="Read more about pricing">Read more</a>')).toEqual([]);
    expect(rules('<a href="/p" title="Pricing"></a>')).toEqual([]);
    expect(rules('<a href="/"><img src="logo.png" alt=""></a>')).toEqual(['link-purpose']);
    expect(rules('<a href="/p">Read more</a>')).toEqual(['link-purpose']);
  });

  it('ends a link or label at the next one, so unclosed tags are each judged once', () => {
    expect(rules('<a href="/a"><a href="/b">Pricing</a>')).toEqual(['link-purpose']);
    expect(rules('<label>Name<label>Email</label><input name="a">')).toEqual(['form-label']);
    expect(rules(`${'<a href="/x">'.repeat(50)}</a>`)).toHaveLength(50);
    // Unclosed openers do not blank the rest of the page.
    expect(rules('<label><select>Text</label><input name="a"><!-- <p>')).toEqual(['form-label']);
  });

  it('treats a repeated id as a failure only when something refers to it', () => {
    const unused = scanSource(page('<p id="a">One</p><p id="a">Two</p>'), { target: 'p.html' });
    expect(unused.findings).toHaveLength(1);
    expect(unused.findings[0]).toMatchObject({
      ruleId: 'duplicate-id',
      classification: 'advisory',
      severity: 'warning',
      wcag: [],
    });

    const used = scanSource(page('<label for="a">Name</label><input id="a"><p id="a">Two</p>'), {
      target: 'p.html',
    });
    expect(used.findings[0]).toMatchObject({
      ruleId: 'duplicate-id',
      classification: 'normative',
      severity: 'error',
      wcag: ['1.3.1', '4.1.2'],
    });
  });
});
