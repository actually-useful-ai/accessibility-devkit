import { describe, expect, it } from 'vitest';

import {
  analyzeReadableText,
  assessTimeLimit,
  exceedsFlashFrequencyLimit,
  findNearestPassingColor,
  getContrastRatio,
  meetsContrastThreshold,
} from './index';

describe('contrast', () => {
  it('calculates WCAG contrast and accepts short hex', () => {
    expect(getContrastRatio('#fff', '#000000')).toBeCloseTo(21, 10);
    expect(meetsContrastThreshold('#777', '#fff', 'AA', 'large')).toBe(true);
  });

  it.each(['', '#12', '#abcd', '#gggggg', 'red', '#00000000'])(
    'rejects invalid color %j',
    (color) => {
      expect(() => getContrastRatio(color, '#fff')).toThrow(/hex color/i);
    },
  );

  it('finds the nearest grayscale adjustment that passes', () => {
    const result = findNearestPassingColor('#aaaaaa', '#ffffff');
    expect(result).toBe('#767676');
    expect(meetsContrastThreshold(result, '#ffffff')).toBe(true);
  });
});

describe('readable-text analysis', () => {
  it('labels the formulas as English-specific approximations', () => {
    const result = analyzeReadableText('We can help. Ask us any time.');
    expect(result.language).toBe('en');
    expect(result.method).toBe('english-heuristic');
    expect(result.words).toBe(7);
    expect(result.fleschKincaidGrade).toBeLessThan(5);
  });
});

describe('flash frequency screening', () => {
  it('treats frequency above three hertz as a potential concern only', () => {
    expect(exceedsFlashFrequencyLimit(3)).toBe(false);
    expect(exceedsFlashFrequencyLimit(3.01)).toBe(true);
    expect(() => exceedsFlashFrequencyLimit(-1)).toThrow(/non-negative/i);
  });
});

describe('time-limit assessment', () => {
  it('passes when the time limit can be disabled', () => {
    expect(assessTimeLimit({ canDisable: true })).toMatchObject({
      status: 'passes',
      satisfiedBy: 'disabled',
    });
  });

  it('checks the ten-times adjustment boundary', () => {
    expect(assessTimeLimit({ adjustmentMultiplier: 9.999 })).toMatchObject({ status: 'fails' });
    expect(assessTimeLimit({ adjustmentMultiplier: 10 })).toMatchObject({
      status: 'passes',
      satisfiedBy: 'adjustment',
    });
  });

  it('checks the warning and extension boundaries together', () => {
    expect(assessTimeLimit({ warningDurationMs: 19_999, extensionCount: 10 })).toMatchObject({
      status: 'fails',
    });
    expect(assessTimeLimit({ warningDurationMs: 20_000, extensionCount: 9 })).toMatchObject({
      status: 'fails',
    });
    expect(assessTimeLimit({ warningDurationMs: 20_000, extensionCount: 10 })).toMatchObject({
      status: 'passes',
      satisfiedBy: 'extensions',
    });
  });

  it('routes essential and real-time exceptions to manual review', () => {
    expect(assessTimeLimit({ essential: true })).toMatchObject({ status: 'manual' });
    // A limit that can be turned off already passes; the exception is not needed.
    expect(assessTimeLimit({ essential: true, canDisable: true })).toMatchObject({
      status: 'passes',
      satisfiedBy: 'disabled',
    });
    expect(assessTimeLimit({ realTime: true })).toMatchObject({ status: 'manual' });
  });
});

describe('limits the helpers must not paper over', () => {
  it('throws when no color can reach the threshold instead of returning one that fails', () => {
    expect(() => findNearestPassingColor('#777777', '#777777', 'AAA')).toThrow(RangeError);
    expect(findNearestPassingColor('#777777', '#777777', 'AA')).toBe('#050505');
  });

  it('exempts a time limit longer than 20 hours', () => {
    const twentyHours = 20 * 60 * 60 * 1000;
    expect(assessTimeLimit({ limitMs: twentyHours + 1 })).toMatchObject({
      status: 'passes',
      satisfiedBy: 'over-20-hours',
    });
    expect(assessTimeLimit({ limitMs: twentyHours })).toMatchObject({ status: 'fails' });
    expect(() => assessTimeLimit({ limitMs: -1 })).toThrow(RangeError);
  });
});

describe('sentences that end inside a quote', () => {
  it('counts a sentence that ends with a closing quote or bracket', () => {
    expect(analyzeReadableText('He said "stop." Then he left.').sentences).toBe(2);
    expect(analyzeReadableText('It works (mostly.) Try it.').sentences).toBe(2);
    expect(analyzeReadableText('Dr. Smith paid 3.14 dollars. Then he left.').sentences).toBe(2);
    expect(analyzeReadableText('Use e.g. short words. Keep it clear.').sentences).toBe(2);
  });
});

describe('sentence splitting cost', () => {
  it('stays fast on a long run of titles', () => {
    const text = `a.b.c.d ${'Dr. '.repeat(40_000)}end.`;
    const started = performance.now();
    expect(analyzeReadableText(text).sentences).toBe(1);
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it('tries a long run of stops once, not once per character', () => {
    const time = (length: number): number => {
      const text = `${'!'.repeat(length)}x`;
      const started = performance.now();
      expect(analyzeReadableText(text).sentences).toBe(1);
      return performance.now() - started;
    };
    time(20_000);
    const base = Math.min(time(20_000), time(20_000));
    const scaled = Math.min(time(80_000), time(80_000));
    expect(scaled).toBeLessThan(base * 9 + 50);
  });
});

describe('assessTimeLimit input', () => {
  it('refuses a policy whose flags are not true or false', () => {
    expect(() => assessTimeLimit({ canDisable: 'false' } as never)).toThrow(TypeError);
    expect(() => assessTimeLimit(null as never)).toThrow(TypeError);
    expect(() => assessTimeLimit({ limitMs: true } as never)).toThrow(RangeError);
    expect(assessTimeLimit({ limitMs: null, canDisable: true } as never).status).toBe('passes');
  });
});
