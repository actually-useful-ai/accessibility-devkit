// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  applyTextSpacingTest,
  applyTypographyPreference,
  findHorizontalOverflow,
  findNearestPassingColor,
  getContrastRatio,
  meetsContrastThreshold,
  prefersForcedColors,
  simulateColorVisionDeficiency,
  type ColorVisionDeficiency,
} from './index';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('contrast ratio', () => {
  it('returns the WCAG endpoints and is symmetric', () => {
    expect(getContrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 10);
    expect(getContrastRatio('#777777', '#777777')).toBeCloseTo(1, 10);
    expect(getContrastRatio('#ffffff', '#777777')).toBeCloseTo(
      getContrastRatio('#777777', '#ffffff'),
      10,
    );
  });

  it('rejects invalid colors rather than interpreting them as black', () => {
    expect(() => getContrastRatio('not-a-color', '#fff')).toThrow(/hex color/i);
  });
});

describe('WCAG thresholds', () => {
  it('applies the AA normal and large-text thresholds separately', () => {
    expect(meetsContrastThreshold('#777777', '#ffffff', 'AA', 'normal')).toBe(false);
    expect(meetsContrastThreshold('#777777', '#ffffff', 'AA', 'large')).toBe(true);
  });

  it('applies the AAA threshold', () => {
    expect(meetsContrastThreshold('#000000', '#ffffff', 'AAA', 'normal')).toBe(true);
    expect(meetsContrastThreshold('#767676', '#ffffff', 'AAA', 'normal')).toBe(false);
  });
});

describe('accessible color adjustment', () => {
  it('preserves a color that already passes', () => {
    expect(findNearestPassingColor('#000000', '#ffffff')).toBe('#000000');
  });

  it('adjusts a failing color until it passes the requested threshold', () => {
    const adjusted = findNearestPassingColor('#aaaaaa', '#ffffff');

    expect(adjusted).toBe('#767676');
    expect(meetsContrastThreshold(adjusted, '#ffffff', 'AA', 'normal')).toBe(true);
  });
});

describe('color-vision simulation', () => {
  it('returns a simulated hex color for every supported deficiency type', () => {
    const types: ColorVisionDeficiency[] = [
      'protanopia',
      'deuteranopia',
      'tritanopia',
      'achromatopsia',
    ];

    for (const type of types) {
      expect(simulateColorVisionDeficiency('#ff6347', type)).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(simulateColorVisionDeficiency('#ff6347', 'achromatopsia')).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe('readable typography', () => {
  it('applies a dyslexia-friendly font and restores the prior inline styles', () => {
    const el = document.createElement('p');
    el.style.lineHeight = '1';
    document.body.appendChild(el);

    const restore = applyTypographyPreference(el, {
      fontFamily: 'Atkinson Hyperlegible, sans-serif',
      lineHeight: '1.6',
    });
    expect(el.style.fontFamily).toContain('Atkinson Hyperlegible');
    expect(el.style.lineHeight).toBe('1.6');

    restore();
    expect(el.style.fontFamily).toBe('');
    expect(el.style.lineHeight).toBe('1');
  });

  it('applies and restores the complete WCAG text-spacing test override', () => {
    const el = document.createElement('article');
    el.style.lineHeight = '1';
    el.innerHTML = '<p>First</p><p>Second</p>';
    document.body.appendChild(el);
    const paragraphs = Array.from(el.querySelectorAll('p'));

    const restore = applyTextSpacingTest(el);
    expect(el.style.lineHeight).toBe('1.5');
    expect(paragraphs[0].style.marginBlockEnd).toBe('2em');

    restore();
    expect(el.style.lineHeight).toBe('1');
    expect(paragraphs[0].style.marginBlockEnd).toBe('');
  });

  it('overrides spacing an author set on elements inside, and restores it exactly', () => {
    const el = document.createElement('article');
    el.innerHTML =
      '<p style="line-height: 1; letter-spacing: 0 !important">Tight</p><span>Plain</span>';
    document.body.appendChild(el);
    const [paragraph, span] = Array.from(el.children) as HTMLElement[];
    const before = paragraph.getAttribute('style');

    const restore = applyTextSpacingTest(el);
    expect(paragraph.style.lineHeight).toBe('1.5');
    expect(paragraph.style.letterSpacing).toBe('0.12em');
    expect(paragraph.style.getPropertyPriority('letter-spacing')).toBe('important');
    expect(span.style.wordSpacing).toBe('0.16em');

    restore();
    expect(paragraph.getAttribute('style')).toBe(before);
    expect(span.hasAttribute('style')).toBe(false);
    expect(el.hasAttribute('style')).toBe(false);
  });
});

describe('forced colors', () => {
  it('reports the forced-colors media query', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(forced-colors: active)',
    }));
    expect(prefersForcedColors()).toBe(true);
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    expect(prefersForcedColors()).toBe(false);
  });
});

describe('horizontal overflow', () => {
  const place = (element: Element, left: number, right: number): void => {
    element.getBoundingClientRect = () =>
      ({ left, right, width: right - left, top: 0, bottom: 10, height: 10 }) as DOMRect;
  };

  it('returns the outermost element that is wider than the viewport', () => {
    document.body.innerHTML =
      '<main id="main"><p id="fits">Text</p><div id="wide"><img id="inner"></div></main>';
    place(document.getElementById('main')!, 0, 320);
    place(document.getElementById('fits')!, 0, 300);
    place(document.getElementById('wide')!, 0, 500);
    place(document.getElementById('inner')!, 0, 500);

    const found = findHorizontalOverflow(document, { viewportWidth: 320 });
    expect(found.map(({ element, overflowPx }) => [element.id, overflowPx])).toEqual([
      ['wide', 180],
    ]);
  });

  it('leaves out content inside an element that scrolls sideways', () => {
    document.body.innerHTML =
      '<div id="scroller" style="overflow-x: auto"><table id="table"></table></div>';
    place(document.getElementById('scroller')!, 0, 320);
    place(document.getElementById('table')!, 0, 900);
    expect(findHorizontalOverflow(document, { viewportWidth: 320 })).toEqual([]);
  });

  it('ignores overflow within the tolerance', () => {
    document.body.innerHTML = '<p id="edge">Text</p>';
    place(document.getElementById('edge')!, 0, 320.5);
    expect(findHorizontalOverflow(document, { viewportWidth: 320 })).toEqual([]);
  });
});

describe('text spacing on a single paragraph', () => {
  it('sets paragraph spacing on the element itself when it is a paragraph', () => {
    document.body.innerHTML = '<p id="only">Text</p>';
    const paragraph = document.getElementById('only')!;
    const restore = applyTextSpacingTest(paragraph);
    expect(paragraph.getAttribute('style')).toContain('margin-block-end');
    restore();
    expect(paragraph.getAttribute('style')).toBeNull();
  });
});
