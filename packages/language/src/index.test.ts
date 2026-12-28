// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';

import {
  annotateAbbreviations,
  countSyllables,
  findComplexWords,
  findLongSentences,
  readabilityScores,
  readingLevel,
} from './index';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('syllable counting', () => {
  it('handles short words, silent-e, and long words', () => {
    expect(countSyllables('cat')).toBe(1);
    expect(countSyllables('cake')).toBe(1);
    expect(countSyllables('apple')).toBe(2);
    expect(countSyllables('accessibility')).toBe(6);
    expect(countSyllables('')).toBe(0);
  });
});

describe('readability scores', () => {
  it.each([
    'He said "stop." Then he left.',
    'He said “stop!” Then he left.',
    'He said ‘stop?’ Then he left.',
    'He said (stop.) Then he left.',
    'He said [stop.] Then he left.',
    'He said {stop.} Then he left.',
    'He said ("stop!") Then he left.',
  ])('counts sentences ending inside quotes or brackets: %s', (text) => {
    expect(readabilityScores(text)).toEqual(readabilityScores('He said stop. Then he left.'));
    expect(readabilityScores(text).sentences).toBe(2);
    expect(findLongSentences(text, 3)).toEqual([]);
    expect(findLongSentences(text, 2)).toHaveLength(2);
    expect(readingLevel(text)).toEqual(readingLevel('He said stop. Then he left.'));
  });

  it('keeps decimal numbers and internal abbreviation periods within a sentence', () => {
    const text = 'He said "U.S. prices rose 3.14 percent." Then he left.';
    expect(readabilityScores(text).sentences).toBe(2);
    expect(findLongSentences(text, 3)).toHaveLength(1);
    expect(findLongSentences(text, 3)[0]).toContain('3.14');
    expect(findLongSentences(text, 3)[0]).toContain('U.S.');
  });

  it.each([
    'Dr. Smith paid 3.14 dollars. Then he left.',
    'Use e.g. short words. Keep it clear.',
    'That is i.e. a hint. Try it now.',
    'He said "3.14 is pi." Then he left.',
  ])('preserves abbreviation and decimal boundaries: %s', (text) => {
    expect(readabilityScores(text).sentences).toBe(2);
    expect(findLongSentences(text, 0)).toHaveLength(2);
  });

  it('scores a simple sentence as very easy, low grade', () => {
    const scores = readabilityScores('The cat sat on the mat.');
    expect(scores).toMatchObject({ language: 'en', method: 'english-heuristic' });
    expect(scores.words).toBe(6);
    expect(scores.sentences).toBe(1);
    expect(scores.fleschReadingEase).toBeGreaterThan(90);
    expect(scores.fleschKincaidGrade).toBeLessThan(3);
  });

  it('returns zeroed scores for empty input without dividing by zero', () => {
    const scores = readabilityScores('   ');
    expect(scores).toMatchObject({ words: 0, sentences: 0, fleschKincaidGrade: 0 });
  });

  it('bands a dense sentence as harder than a plain one', () => {
    const plain = readingLevel('We can help. Ask us any time.');
    const dense = readingLevel(
      'The aforementioned constitutional infrastructure necessitates comprehensive administrative reconfiguration.',
    );
    expect(plain.band).toBe('easy');
    expect(dense.band).toBe('difficult');
    expect(dense.grade).toBeGreaterThan(plain.grade);
  });
});

describe('plain-language flags', () => {
  it('flags sentences over the word limit', () => {
    const text =
      'This one sentence deliberately runs on and on and on and on with far too many small ordinary words to ever stay readable for anyone. Short one.';
    const long = findLongSentences(text, 20);
    expect(long).toHaveLength(1);
    expect(long[0]).toContain('runs on');
  });

  it('returns distinct multi-syllable words only', () => {
    const complex = findComplexWords('The accessibility of accessibility matters to everyone.', 4);
    expect(complex).toEqual(['accessibility']);
  });
});

describe('abbreviation annotation', () => {
  it('optionally writes each expansion visibly at its first occurrence', () => {
    document.body.innerHTML = '<p>WCAG and ARIA. WCAG again.</p><p>ARIA again.</p>';
    const count = annotateAbbreviations(
      document.body,
      {
        ARIA: 'Accessible Rich Internet Applications',
        WCAG: 'Web Content Accessibility Guidelines',
      },
      { expandFirstUse: true },
    );

    expect(count).toBe(2);
    expect(document.body.textContent).toBe(
      'WCAG (Web Content Accessibility Guidelines) and ARIA (Accessible Rich Internet Applications). WCAG again.ARIA again.',
    );
    expect(
      Array.from(document.querySelectorAll('abbr'), (el) => [el.textContent, el.title]),
    ).toEqual([
      ['WCAG', 'Web Content Accessibility Guidelines'],
      ['ARIA', 'Accessible Rich Internet Applications'],
    ]);
  });

  it('keeps visible expansions as literal text and leaves existing abbreviations untouched', () => {
    document.body.innerHTML = '<p><abbr title="existing">HTML</abbr> HTML and CSS.</p>';
    const count = annotateAbbreviations(
      document.body,
      {
        HTML: '<b>CSS & markup</b>',
        CSS: 'Cascading Style Sheets',
      },
      { expandFirstUse: true },
    );

    expect(count).toBe(2);
    expect(document.body.textContent).toBe(
      'HTML HTML (<b>CSS & markup</b>) and CSS (Cascading Style Sheets).',
    );
    expect(document.querySelector('b')).toBeNull();
    expect(document.querySelector('abbr')?.outerHTML).toBe('<abbr title="existing">HTML</abbr>');
    expect(document.querySelectorAll('abbr')).toHaveLength(3);
  });

  it('annotates several terms in the same text', () => {
    document.body.innerHTML = '<p>WCAG and ARIA and HTML.</p>';
    const count = annotateAbbreviations(document.body, {
      HTML: 'HyperText Markup Language',
      WCAG: 'Web Content Accessibility Guidelines',
      ARIA: 'Accessible Rich Internet Applications',
    });
    expect(count).toBe(3);
    expect(Array.from(document.querySelectorAll('abbr'), (el) => el.textContent)).toEqual([
      'WCAG',
      'ARIA',
      'HTML',
    ]);
    expect(document.body.textContent).toBe('WCAG and ARIA and HTML.');
  });

  it('matches a term that ends in a full stop, and only as a whole word', () => {
    document.body.innerHTML =
      '<p>Made in the U.S. and sold as XU.S. elsewhere. HTMLish is not HTML</p>';
    const count = annotateAbbreviations(document.body, {
      'U.S.': 'United States',
      HTML: 'HyperText Markup Language',
    });
    expect(count).toBe(2);
    const [first, second] = Array.from(document.querySelectorAll('abbr'));
    expect(first.previousSibling?.textContent).toBe('Made in the ');
    expect(second.previousSibling?.textContent).toMatch(/is not $/);
  });

  it.each([false, true])(
    'leaves style, script and textarea content alone (expand: %s)',
    (expandFirstUse) => {
      document.body.innerHTML =
        '<style>.CSS { color: red }</style><script>var CSS = 1;</script><textarea>CSS</textarea><p>CSS</p>';
      expect(
        annotateAbbreviations(document.body, { CSS: 'Cascading Style Sheets' }, { expandFirstUse }),
      ).toBe(1);
      expect(document.querySelector('abbr')?.parentElement?.tagName).toBe('P');
      expect(document.querySelector('style')?.textContent).toBe('.CSS { color: red }');
    },
  );

  it('wraps the first occurrence and leaves existing abbr elements alone', () => {
    document.body.innerHTML = '<p>WCAG covers this. WCAG again. <abbr>WCAG</abbr></p>';

    const count = annotateAbbreviations(document.body, {
      WCAG: 'Web Content Accessibility Guidelines',
    });

    expect(count).toBe(1);
    const titled = document.body.querySelectorAll(
      'abbr[title="Web Content Accessibility Guidelines"]',
    );
    expect(titled).toHaveLength(1);
    expect(titled[0].textContent).toBe('WCAG');
  });
});
