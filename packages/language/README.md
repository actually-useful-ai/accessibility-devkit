# @accessibility-devkit/language

Utilities for reading level and literacy: readability scoring, plain-language flags, and abbreviation annotation. These support people with reading, language, and learning disabilities, and help with WCAG 3.1.5 Reading Level, a Level AAA success criterion.

```bash
npm install @accessibility-devkit/language
```

Readability formulas are English-specific approximations. They surface editing clues; only human comprehension and task testing can show whether the content works for its audience.

## Readability Scores

### readabilityScores / readingLevel

Computes Flesch Reading Ease, Flesch–Kincaid grade, and the Automated Readability Index from a block of text. `readingLevel` summarises it into a coarse band, where `'easy'` corresponds to roughly the lower-secondary (~grade 9) target named by WCAG 3.1.5.

```ts
import { readabilityScores, readingLevel } from '@accessibility-devkit/language';

readabilityScores(paragraph).fleschKincaidGrade; // e.g. 7.4
readingLevel(paragraph).band; // 'easy' | 'moderate' | 'difficult'
```

Scores return `language: 'en'` and `method: 'english-heuristic'`. Syllables are estimated, not looked up, so results guide editing rather than certify a reading level.

I get two sentences for `He said "stop." Then he left.` Closing quotes and brackets count as part of the sentence ending in both scores and long-sentence checks. Decimal points, common titles such as `Dr.`, and internal periods in abbreviations such as `U.S.` stay within a sentence. I still review ambiguous abbreviations in context.

## Plain-language Flags

### findLongSentences / findComplexWords

Surface the two most fixable readability problems: over-long sentences and multi-syllable words.

```ts
import { findLongSentences, findComplexWords } from '@accessibility-devkit/language';

findLongSentences(text, 20); // sentences over 20 words
findComplexWords(text, 4); // distinct words of 4+ syllables
```

## Abbreviations (WCAG 3.1.4)

### annotateAbbreviations

I pass `{ expandFirstUse: true }` to write each expansion visibly at its first matching occurrence: `WCAG (Web Content Accessibility Guidelines)`. The abbreviation stays inside `<abbr title>`, with the expansion beside it as plain text, so keyboard and touch readers can read it too (WCAG 3.1.4). Existing `<abbr>` elements, and the contents of `<script>`, `<style>` and `<textarea>`, are left untouched.

```ts
import { annotateAbbreviations } from '@accessibility-devkit/language';

annotateAbbreviations(
  article,
  {
    WCAG: 'Web Content Accessibility Guidelines',
    ARIA: 'Accessible Rich Internet Applications',
  },
  { expandFirstUse: true },
);
```

I omit the option or set it to `false` to keep the existing behavior: only the first occurrence is wrapped in `<abbr title>`, with no visible expansion. A title alone does not reliably reach keyboard or touch readers, so I provide a visible expansion or glossary when using that default. The return value remains the number of abbreviations annotated.

## License

MIT. Author: Luke Steuber.
