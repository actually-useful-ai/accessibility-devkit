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
  const page = (body: string): string =>
    `<html lang="en"><title>Page</title><body>${body}</body></html>`;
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

describe('document and control rules', () => {
  const page = (body: string, head = '<title>Page</title>'): string =>
    `<html lang="en"><head>${head}</head><body>${body}</body></html>`;
  const rules = (source: string, fragment = false): string[] =>
    ruleIds(scanSource(source, { target: 'page.html', fragment }).findings);

  it('reports a missing or empty title and a malformed language', () => {
    expect(rules(page('<p>Text</p>', ''))).toEqual(['document-title']);
    expect(rules(page('<p>Text</p>', '<title> </title>'))).toEqual(['document-title']);
    expect(rules('<html lang="english_US"><title>Page</title></html>')).toEqual([
      'document-language-invalid',
    ]);
    expect(rules('<html lang="zh-Hant-TW"><title>Page</title></html>')).toEqual([]);
    expect(rules('<html lang="{{ locale }}"><title>Page</title></html>')).toEqual([]);
  });

  it('skips whole-document rules for a fragment', () => {
    expect(rules('<button>Save</button>')).toEqual(['document-language', 'document-title']);
    expect(rules('<button>Save</button>', true)).toEqual([]);
    expect(rules('<button></button>', true)).toEqual(['button-name']);
  });

  it('reports buttons and frames without a name', () => {
    expect(rules(page('<button><svg></svg></button><input type="button">'))).toEqual([
      'button-name',
      'button-name',
    ]);
    expect(
      rules(
        page(
          '<button aria-label="Close"><svg></svg></button><button><img src="s.png" alt="Search"></button><input type="button" value="Go">',
        ),
      ),
    ).toEqual([]);
    expect(rules(page('<iframe src="a.html"></iframe>'))).toEqual(['frame-title']);
    expect(rules(page('<iframe src="a.html" title="Map"></iframe>'))).toEqual([]);
  });

  it('reports a viewport that stops zoom', () => {
    const viewport = (content: string): string[] =>
      rules(page('', `<title>Page</title><meta name="viewport" content="${content}">`));
    expect(viewport('width=device-width, user-scalable=no')).toEqual(['meta-viewport']);
    expect(viewport('width=device-width, maximum-scale=1.0')).toEqual(['meta-viewport']);
    expect(viewport('width=device-width, initial-scale=1, maximum-scale=5')).toEqual([]);
  });

  it('reports roles that do not exist and focusable controls hidden from assistive technology', () => {
    expect(rules(page('<div role="buton">Go</div>'))).toEqual(['aria-role-invalid']);
    expect(
      rules(page('<div role="doc-chapter"></div><div role="{{ role }}"></div><p role="none"></p>')),
    ).toEqual([]);
    expect(
      rules(
        page('<a href="/a" aria-hidden="true">A</a><div tabindex="0" aria-hidden="true"></div>'),
      ),
    ).toEqual(['aria-hidden-focus', 'aria-hidden-focus']);
    expect(rules(page('<div tabindex="-1" aria-hidden="true"></div>'))).toEqual([]);
  });

  it('reports an empty heading as advisory', () => {
    const report = scanSource(page('<h1></h1><h2><img src="l.png" alt="Logo"></h2>'), {
      target: 'page.html',
    });
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      ruleId: 'empty-heading',
      classification: 'advisory',
      severity: 'warning',
    });
  });

  it('files autoplaying media under audio control and a timed refresh under timing', () => {
    const report = scanSource(
      page(
        '<video autoplay src="v.mp4"></video>',
        '<title>Page</title><meta http-equiv="refresh" content="30">',
      ),
      { target: 'page.html' },
    );
    const timing = report.manualChecks.filter((check) => check.ruleId === 'timing-media-control');
    expect(timing.map((check) => check.wcag)).toEqual([['2.2.1'], ['1.4.2', '2.2.2']]);
  });
});

describe('locations', () => {
  it('counts a column in characters, including ones outside the Basic Multilingual Plane', () => {
    const report = scanSource(
      '<html lang="en"><title>Page</title>\n<p>\u{1F600}\u{1F600} <img src="x.png"></p>\n\n<img src="y.png"></html>',
      { target: 'page.html' },
    );
    expect(report.findings.map((finding) => finding.location)).toMatchObject([
      { line: 2, column: 7 },
      { line: 4, column: 1 },
    ]);
  });

  it('scans a page with tens of thousands of tags in time that grows with its size', () => {
    const page = (rows: number): string =>
      `<html lang="en"><title>Page</title>${'<p><img src="x.png" alt="x"></p>\n'.repeat(rows)}</html>`;
    const time = (source: string): number => {
      const started = performance.now();
      expect(scanSource(source, { target: 'page.html' }).findings).toEqual([]);
      return performance.now() - started;
    };
    const small = page(10_000);
    const large = page(40_000);
    time(small); // warm up
    const base = Math.min(time(small), time(small));
    const scaled = Math.min(time(large), time(large));
    // Four times the page should cost about four times as long. Counting
    // newlines per tag, as the scanner once did, costs sixteen times. A fixed
    // time limit would depend on how busy the machine is.
    expect(scaled).toBeLessThan(base * 9 + 50);
  });
});

describe('edge cases found in review', () => {
  const rules = (body: string): string[] =>
    ruleIds(
      scanSource(`<html lang="en"><title>Page</title><body>${body}</body></html>`, {
        target: 'page.html',
      }).findings,
    );

  it('does not treat an anchor without href as a link', () => {
    expect(rules('<a id="section"></a>')).toEqual([]);
    expect(rules('<a href="/x"></a>')).toEqual(['link-purpose']);
  });

  it('reads the leading integer of a tabindex and survives malformed CSS numbers', () => {
    expect(rules('<div tabindex="1x">One</div>')).toEqual(['focus-positive-tabindex']);
    expect(rules('<button style="width:1.2.3px">Save</button>')).toEqual([]);
  });

  it('counts a column after a comment that holds a wide character', () => {
    const report = scanSource(
      '<html lang="en"><title>P</title><!--\u{1F600}--><img src="x"></html>',
      {
        target: 'page.html',
      },
    );
    expect(report.findings[0].location).toMatchObject({ line: 1, column: 41 });
  });
});

describe('hidden content and static names', () => {
  const rules = (source: string): string[] =>
    ruleIds(scanSource(source, { target: 'page.html', fragment: true }).findings);

  it('recognizes raw-text openers only after reading a complete tag', () => {
    expect(rules('<div data-x="<script>"><img src="real.png"></div><script></script>')).toEqual([
      'image-alt-missing',
    ]);
    expect(rules("<div data-x='<style>'><img src='real.png'></div><style></style>")).toEqual([
      'image-alt-missing',
    ]);
    expect(rules('<div data-x="<!--"><img src="real.png"></div><!-- done -->')).toEqual([
      'image-alt-missing',
    ]);
    expect(
      rules('<button data-x="</button>"></button><script>"<button></button>"</script>'),
    ).toEqual(['button-name']);
    expect(rules('<button><script aria-label="Save">Save</script></button>')).toEqual([
      'button-name',
    ]);
  });

  it('treats textarea and title contents as text while checking their own tags', () => {
    expect(
      rules('<textarea aria-label="HTML example"><img src="x"><button></button></textarea>'),
    ).toEqual([]);
    expect(rules('<textarea><img src="x"><button></button></textarea>')).toEqual(['form-label']);
    expect(rules('<label><textarea>Default text</textarea></label>')).toEqual(['form-label']);
    expect(rules('<label>Example<textarea><button></button></textarea></label>')).toEqual([]);
    expect(rules('<title><img src="x"><button></button></title>')).toEqual([]);
    expect(
      rules(
        '<textarea aria-label="Example"><script></textarea><img src="real.png"><script></script>',
      ),
    ).toEqual(['image-alt-missing']);
  });

  it('keeps hidden ids indexed while skipping hidden element findings', () => {
    expect(
      rules(
        '<div hidden><button></button><input><img src="x"><a href="/go"></a><h1></h1><iframe></iframe></div>',
      ),
    ).toEqual([]);
    expect(rules('<button hidden></button><input hidden><img hidden src="x">')).toEqual([]);
    expect(
      rules('<div hidden><div hidden><input></div><button></button></div><button></button>'),
    ).toEqual(['button-name']);
    expect(
      rules(
        '<div hidden><span id="n">Name</span><input id="f"><i id="d"></i></div><button aria-labelledby="n"></button><label for="f">Name</label><p id="f"></p><p aria-describedby="d"></p><i id="d"></i>',
      ),
    ).toEqual(['duplicate-id', 'duplicate-id']);
    expect(rules('<div hidden><span id="d"></span></div><span id="d"></span>')).toEqual([
      'duplicate-id',
    ]);
  });

  it('excludes aria-hidden descendant text and alternatives from names', () => {
    expect(rules('<button><span aria-hidden="true">Save</span></button>')).toEqual(['button-name']);
    expect(rules('<a href="/go"><span aria-hidden="true">Save</span></a>')).toEqual([
      'link-purpose',
    ]);
    expect(rules('<h1><span aria-hidden="true">Save</span></h1>')).toEqual(['empty-heading']);
    expect(
      rules(
        '<button><span aria-hidden="true"><img alt="Save" src="x"><span aria-label="Save"></span></span></button>',
      ),
    ).toEqual(['button-name']);
    expect(rules('<button>Save<span aria-hidden="true">decoration</span></button>')).toEqual([]);
    expect(rules('<button><span hidden>Save</span></button>')).toEqual(['button-name']);
    expect(rules('<a href="/go">Read<span aria-hidden="true">this</span>more</a>')).toEqual([
      'link-purpose',
    ]);
  });

  it('reports focusable descendants of aria-hidden ancestors', () => {
    expect(
      rules(
        '<div aria-hidden="true"><button>Save</button><a href="/go">Go</a><input aria-label="Name"><div tabindex="0"></div></div>',
      ),
    ).toEqual(['aria-hidden-focus', 'aria-hidden-focus', 'aria-hidden-focus', 'aria-hidden-focus']);
    expect(
      rules('<div aria-hidden="true"><div aria-hidden="false"><button>Save</button></div></div>'),
    ).toEqual(['aria-hidden-focus']);
    expect(
      rules(
        '<div aria-hidden="true"><button disabled>Save</button><div tabindex="-1"></div><input type="hidden"></div><button>Save</button>',
      ),
    ).toEqual([]);
    expect(rules('<div hidden aria-hidden="true"><button>Save</button></div>')).toEqual([]);
  });

  it('requires referenced text or alternatives without following reference cycles', () => {
    expect(rules('<span id="n"></span><button aria-labelledby="n"></button>')).toEqual([
      'button-name',
    ]);
    expect(
      rules(
        '<span id="n">&#32;</span><button aria-labelledby="missing n"></button><input aria-labelledby="n"><a href="/go" aria-labelledby="n"></a><h1 aria-labelledby="n"></h1>',
      ),
    ).toEqual(['form-label', 'link-purpose', 'button-name', 'empty-heading']);
    expect(rules('<span id="n">Name</span><button aria-labelledby="n"></button>')).toEqual([]);
    expect(
      rules('<span id="n" aria-label="Name"></span><button aria-labelledby="n"></button>'),
    ).toEqual([]);
    expect(rules('<img id="n" src="x" alt="Name"><button aria-labelledby="n"></button>')).toEqual(
      [],
    );
    expect(
      rules('<span id="n"><img src="x" alt="Name"></span><button aria-labelledby="n"></button>'),
    ).toEqual([]);
    expect(
      rules(
        '<span hidden id="n"><span hidden>Name</span></span><button aria-labelledby="n"></button>',
      ),
    ).toEqual([]);
    expect(
      rules(
        '<div aria-hidden="true"><span id="n">Name</span></div><button aria-labelledby="n"></button>',
      ),
    ).toEqual([]);
    expect(
      rules(
        '<span id="a" aria-labelledby="b"></span><span id="b" aria-labelledby="a"></span><button aria-labelledby="a"></button><button aria-labelledby="b"></button>',
      ),
    ).toEqual(['button-name', 'button-name']);
    expect(
      rules(
        '<span id="a" aria-labelledby="b"></span><span id="b" aria-labelledby="a c"></span><span id="c" aria-label="Save"></span><button aria-labelledby="a"></button><button aria-labelledby="b"></button>',
      ),
    ).toEqual(['button-name', 'button-name']);
    expect(rules('<button id="self" aria-labelledby="self"></button>')).toEqual(['button-name']);
    expect(rules('<button id="self" aria-labelledby="self">Save</button>')).toEqual([]);
  });

  it('names buttons from explicit and wrapping labels', () => {
    expect(rules('<label for="b">Save</label><button id="b"></button>')).toEqual([]);
    expect(rules('<label>Save<button></button></label>')).toEqual([]);
    expect(rules('<label><span>Save</span><span><button></button></span></label>')).toEqual([]);
    expect(rules('<label>Save<button></button><button></button></label>')).toEqual(['button-name']);
    expect(
      rules('<label for="b"><img src="x" alt="Save"></label><button id="b"></button>'),
    ).toEqual([]);
    expect(rules('<label for="b"></label><button id="b"></button>')).toEqual(['button-name']);
    expect(rules('<label><span aria-hidden="true">Save</span><button></button></label>')).toEqual([
      'button-name',
    ]);
  });

  it('requires a nonempty alternative for linked areas and image buttons', () => {
    expect(rules('<area href="/go" alt="">')).toEqual(['image-alt-missing']);
    expect(rules('<area href="/go" alt="&#32;&nbsp;">')).toEqual(['image-alt-missing']);
    expect(rules('<area href="/go" alt="" aria-label="Go">')).toEqual([]);
    expect(rules('<area href="/go" alt="Go"><area alt=""><img src="x" alt="">')).toEqual([]);
    expect(rules('<input type="image" src="x" alt="">')).toEqual(['image-alt-missing']);
  });

  it('decodes the same small reference table for names and relationships', () => {
    expect(rules('<label for="a&#98;">Name</label><input id="ab">')).toEqual([]);
    expect(rules('<label for="ab">Name</label><input id="a&#x62;">')).toEqual([]);
    expect(rules('<button>&#32;</button><button>&nbsp;</button><button>&#x20;</button>')).toEqual([
      'button-name',
      'button-name',
      'button-name',
    ]);
    expect(
      rules(
        '<button aria-label="&nbsp;"></button><span id="n">&#xA0;</span><button aria-labelledby="n"></button>',
      ),
    ).toEqual(['button-name', 'button-name']);
    expect(
      rules('<span id="a&amp;b">Name</span><button aria-labelledby="a&#38;b"></button>'),
    ).toEqual([]);
    expect(rules('<i id="ab"></i><i id="a&#98;"></i><p aria-describedby="a&#x62;"></p>')).toEqual([
      'duplicate-id',
    ]);
    expect(
      rules('<button>&lt;img&gt;&amp;&quot;&apos;</button><button>&unknown;</button>'),
    ).toEqual([]);
    expect(rules('<button>&#0;&#xD800;&#1114112;</button>')).toEqual([]);
    expect(rules('<span id="😀">Name</span><button aria-labelledby="&#x1f600;"></button>')).toEqual(
      [],
    );
    expect(rules('<button>&#133;</button><button>&#65279;</button>')).toEqual(['button-name']);
  });

  it('accepts grandfathered languages and requires an extension subtag', () => {
    for (const lang of [
      'art-lojban',
      'cel-gaulish',
      'en-GB-oed',
      'i-ami',
      'i-bnn',
      'i-default',
      'i-enochian',
      'i-hak',
      'i-klingon',
      'i-lux',
      'i-mingo',
      'i-navajo',
      'i-pwn',
      'i-tao',
      'i-tay',
      'i-tsu',
      'no-bok',
      'no-nyn',
      'sgn-BE-FR',
      'sgn-BE-NL',
      'sgn-CH-DE',
      'zh-guoyu',
      'zh-hakka',
      'zh-min',
      'zh-min-nan',
      'zh-xiang',
      'en-u-ca-gregory',
      'en-x-a',
      '{{locale}}',
    ]) {
      expect(
        ruleIds(
          scanSource(`<html lang="${lang}"><title>Page</title></html>`, { target: 'page.html' })
            .findings,
        ),
        lang,
      ).toEqual([]);
    }
    for (const lang of ['en-u', 'en-a', 'en-x', 'en-u-x-private', 'en-u-ca-a']) {
      expect(
        ruleIds(
          scanSource(`<html lang="${lang}"><title>Page</title></html>`, { target: 'page.html' })
            .findings,
        ),
        lang,
      ).toEqual(['document-language-invalid']);
    }
  });

  it('keeps raw-text title checks and original Unicode locations', () => {
    expect(
      ruleIds(
        scanSource('<html lang="en"><title><img src="x"><button></button></title></html>', {
          target: 'page.html',
        }).findings,
      ),
    ).toEqual([]);
    expect(
      ruleIds(
        scanSource('<html lang="en"><title>&#32;&nbsp;</title></html>', { target: 'page.html' })
          .findings,
      ),
    ).toEqual(['document-title']);
    const report = scanSource(
      '😀<div data-x="<script>"><img src="real.png"></div><script>😀</script>\n😀<button aria-label="&#32;"></button>',
      { target: 'page.html', fragment: true },
    );
    expect(report.findings.map(({ location }) => location)).toEqual([
      { line: 1, column: 25, excerpt: '<img src="real.png">' },
      { line: 2, column: 2, excerpt: '<button aria-label="&#32;">' },
    ]);
    const link = '<a href="/go"><span aria-hidden="true">😀Save</span></a><!--original-->';
    expect(
      scanSource(link, { target: 'page.html', fragment: true }).findings[0].location?.excerpt,
    ).toBe(link);
  });

  it('handles deep text and shared cyclic references without recursive rescans', () => {
    const chain = Array.from(
      { length: 4000 },
      (_, at) => `<span id="n${at}" aria-labelledby="n${(at + 1) % 4000}"></span>`,
    ).join('');
    const controls = '<button aria-labelledby="n0"></button>'.repeat(1000);
    expect(rules(chain + controls)).toHaveLength(1000);
    expect(
      rules(chain.replace('id="n3999"', 'id="n3999" aria-label="Save"') + controls),
    ).toHaveLength(1000);
    expect(rules(chain.replace('id="n0"', 'id="n0" aria-label="Save"') + controls)).toEqual([]);
    expect(
      rules('<button>' + '<span>'.repeat(4000) + 'Save' + '</span>'.repeat(4000) + '</button>'),
    ).toEqual([]);
  });
});

describe('static parser edges', () => {
  const rules = (source: string): string[] =>
    ruleIds(scanSource(source, { target: 'page.html', fragment: true }).findings);

  it('classifies unbounded tabindex integers without numeric conversion', () => {
    for (const value of ['1'.repeat(5000), '+' + '1'.repeat(5000), '\ufeff+01x', '1x', '1.5']) {
      expect(rules(`<div tabindex="${value}"></div>`), value.slice(0, 20)).toEqual([
        'focus-positive-tabindex',
      ]);
    }
    for (const value of [
      '-' + '1'.repeat(5000),
      '0'.repeat(5000),
      '-0',
      '+0',
      '0x10',
      '',
      '+ 1',
      'x1',
      '١',
      '\u00851',
    ]) {
      expect(rules(`<div tabindex="${value}"></div>`), value.slice(0, 20)).toEqual([]);
    }
    for (const value of ['0'.repeat(5000), '-0', '+0', '\ufeff0']) {
      expect(rules(`<div aria-hidden="true" tabindex="${value}"></div>`)).toEqual([
        'aria-hidden-focus',
      ]);
    }
    for (const value of ['-' + '1'.repeat(5000), '\u00850', '١']) {
      expect(rules(`<div aria-hidden="true" tabindex="${value}"></div>`)).toEqual([]);
    }
  });

  it('keeps nested template contents inert and isolated from the open stack', () => {
    expect(rules('<button><template>Go</template></button>')).toEqual(['button-name']);
    expect(rules('<template><img></template>')).toEqual([]);
    expect(
      rules('<button><template><template><img alt="Go"></template>Go</template></button>'),
    ).toEqual(['button-name']);
    expect(
      rules(
        '<template><span id="a">Go</span><template><span id="a"></span></template></template><span id="a"></span><button aria-labelledby="a"></button>',
      ),
    ).toEqual(['button-name']);
    expect(
      rules('<button><template aria-label="Go"><button>Go</button></template></button>'),
    ).toEqual(['button-name']);
    expect(rules('<div hidden><template></div><img></template><img></div><img>')).toEqual([
      'image-alt-missing',
    ]);
    expect(rules('<label><template>Go<input></template><input></label>')).toEqual(['form-label']);
    expect(rules('<p hidden><template><div></div></template><img>')).toEqual([]);
  });

  it('closes an open paragraph before every block start that implies its end', () => {
    const blocks =
      'address article aside blockquote details div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre section table ul'.split(
        ' ',
      );
    for (const block of blocks) {
      for (const hidden of ['hidden', 'aria-hidden="true"']) {
        expect(
          rules(`<p ${hidden}>Hidden<${block}>Text<img></${block}>`),
          `${hidden} ${block}`,
        ).toEqual(['image-alt-missing']);
        expect(
          rules(`<p ${hidden}><span>Hidden<${block}>Text<img></${block}>`),
          `${hidden} span ${block}`,
        ).toEqual(['image-alt-missing']);
      }
      expect(
        rules(`<p id="n"><${block}>Go</${block}><button aria-labelledby="n"></button>`).filter(
          (rule) => rule === 'button-name',
        ),
        block,
      ).toEqual(['button-name']);
    }
    expect(rules('<p aria-hidden="true">Hidden<div><button>Go</button></div>')).toEqual([]);
  });

  it('uses referenced content and aria-label without following another labelledby', () => {
    const prefix = '<span id="a" aria-labelledby="b"></span><span id="b">Go</span>';
    expect(rules(prefix + '<button aria-labelledby="a"></button>')).toEqual(['button-name']);
    expect(
      rules(
        prefix.replace('id="a"', 'id="a" aria-label="Go"') +
          '<button aria-labelledby="a"></button>',
      ),
    ).toEqual([]);
    expect(
      rules(
        '<span id="a" aria-labelledby="b">Go</span><span id="b"></span><button aria-labelledby="a"></button>',
      ),
    ).toEqual([]);
    expect(
      rules(
        prefix +
          '<div id="c"><span aria-labelledby="b"></span></div><button aria-labelledby="c"></button>',
      ),
    ).toEqual(['button-name']);
  });

  it('uses directly referenced hidden text as a name', () => {
    for (const hidden of ['hidden', 'aria-hidden="true"']) {
      expect(
        rules(`<span id="h" ${hidden}>Go</span><button aria-labelledby="h"></button>`),
      ).toEqual([]);
    }
  });

  it('keeps quotes within unquoted attribute values as ordinary characters', () => {
    for (const value of ["it's", 'it"s', "it='s", 'it="s']) {
      expect(rules(`<div data-x=${value}></div><img>`), value).toEqual(['image-alt-missing']);
    }
    expect(rules('<div data-x = "<img>"></div><img>')).toEqual(['image-alt-missing']);
    expect(rules("<div data-x = '<img>'></div><img>")).toEqual(['image-alt-missing']);
  });

  it('ends raw text at a delimited end tag with attributes or a slash', () => {
    for (const name of ['script', 'style', 'textarea', 'title']) {
      for (const suffix of [' foo', '/', '\tfoo', '\nfoo', '\ffoo', '\rfoo']) {
        expect(
          rules(`<${name} aria-label="Example"></${name}${suffix}><img>`),
          name + suffix,
        ).toEqual(['image-alt-missing']);
      }
      expect(rules(`<${name} aria-label="Example"></${name}x><img></${name}>`)).toEqual([]);
      expect(rules(`<${name} aria-label="Example"></${name}\u0085><img></${name}>`)).toEqual([]);
      expect(rules(`<${name} aria-label="Example"></${name}\ufeff><img></${name}>`)).toEqual([]);
    }
  });

  it('keeps the first occurrence of each attribute regardless of case', () => {
    expect(rules('<button aria-label="" aria-label="Go"></button>')).toEqual(['button-name']);
    expect(rules('<button ARIA-LABEL="" aria-label="Go"></button>')).toEqual(['button-name']);
    expect(rules('<button aria-label="Go" aria-label=""></button>')).toEqual([]);
    expect(rules('<span id="a" id="b">Go</span><button aria-labelledby="b"></button>')).toEqual([
      'button-name',
    ]);
  });

  it('uses only HTML ASCII whitespace to tokenize tags and attributes', () => {
    for (const space of ['\u0085', '\u00a0', '\u2028', '\ufeff', '\u3000', '\v']) {
      expect(rules(`<input ${space}aria-label=Go>`), JSON.stringify(space)).toEqual(['form-label']);
      expect(rules(`<input data-x=x${space}aria-label=Go>`), JSON.stringify(space)).toEqual([
        'form-label',
      ]);
      expect(rules(`<input${space} aria-label=Go>`), JSON.stringify(space)).toEqual([]);
    }
    for (const space of ['\t', '\n', '\f', '\r', ' ']) {
      expect(rules(`<input${space}aria-label${space}=${space}Go>`)).toEqual([]);
    }
  });

  it('normalizes Unicode button text consistently', () => {
    for (const space of ['\u0085', '\u00a0', '\u2028', '\ufeff', '\u3000']) {
      expect(rules(`<button>${space}</button>`), JSON.stringify(space)).toEqual(
        space === '\u0085' ? [] : ['button-name'],
      );
      expect(rules(`<button>${space}Go${space}</button>`)).toEqual([]);
    }
  });

  it('treats foreign CDATA as text and HTML CDATA as a bogus comment', () => {
    for (const name of ['svg', 'math']) {
      expect(rules(`<${name}><![CDATA[<img>]]></${name}>`)).toEqual([]);
      expect(rules(`<button><${name}><g><![CDATA[Go]]></g></${name}></button>`)).toEqual([]);
      expect(rules(`<${name}><![CDATA[<img>]]></${name}><img>`)).toEqual(['image-alt-missing']);
      expect(rules(`<${name}><![CDATA[<img>`)).toEqual([]);
      expect(rules(`<button><${name}><![CDATA[&#32;]]></${name}></button>`)).toEqual([]);
    }
    expect(rules('<![CDATA[<img>]]>')).toEqual([]);
    expect(rules('<![CDATA[<img><img>]]>')).toEqual(['image-alt-missing']);
    expect(rules('<button><![CDATA[Go]]></button>')).toEqual(['button-name']);
  });

  it('counts CRLF and lone CR as line breaks and collapses excerpts', () => {
    for (const newline of ['\r', '\r\n', '\n']) {
      const report = scanSource(`<p>${newline}<img>`, { target: 'page.html', fragment: true });
      expect(report.findings.map(({ location }) => location)).toEqual([
        { line: 2, column: 1, excerpt: '<img>' },
      ]);
      const multiline = scanSource(`😀${newline}<img${newline}src="x">${newline}😀<img>`, {
        target: 'page.html',
        fragment: true,
      });
      expect(multiline.findings.map(({ location }) => location)).toEqual([
        { line: 2, column: 1, excerpt: '<img src="x">' },
        { line: 4, column: 2, excerpt: '<img>' },
      ]);
    }
  });
});
