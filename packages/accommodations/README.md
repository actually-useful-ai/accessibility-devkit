# @accessibility-devkit/accommodations

Explicit visual and typography preferences, contrast math, text-spacing override tests, and color-vision simulation.

```bash
npm install @accessibility-devkit/accommodations
```

## Contrast

```js
import {
  findNearestPassingColor,
  getContrastRatio,
  meetsContrastThreshold,
} from '@accessibility-devkit/accommodations';

getContrastRatio('#595959', '#ffffff');
meetsContrastThreshold('#595959', '#ffffff', 'AA', 'normal');
findNearestPassingColor('#aaaaaa', '#ffffff');
```

Invalid colors throw. Suggestions still need browser and human review in the real palette and every interaction state.

## Color-vision deficiency

```js
import { simulateColorVisionDeficiency } from '@accessibility-devkit/accommodations';

simulateColorVisionDeficiency('#ff6347', 'deuteranopia');
```

Supported simulations are `protanopia`, `deuteranopia`, `tritanopia`, and `achromatopsia`. Simulation is a design-review aid. It does not model CVI, low vision, photophobia, or an individual's perception.

Colors are converted from sRGB to linear light before the transform and back afterwards. Versions through 1.1.2 applied it to sRGB values directly, so saturated colors came out too dark (pure red in greyscale was `#363636`; it is now `#7f7f7f`). Greys, black, and white are unchanged.

Tritanopia uses the two-plane method of Brettel, Viénot and Mollon (1997). Version 1.2.0 used a single matrix for it, which merged blue and green into one channel; tritanopia results differ from that version.

## Typography preferences

```js
import { applyTypographyPreference } from '@accessibility-devkit/accommodations';

const restore = applyTypographyPreference(article, {
  fontFamily: 'Atkinson Hyperlegible, sans-serif',
  fontSize: '1.125rem',
  lineHeight: '1.6',
});
```

There is no universal dyslexia typeface or spacing preset. Values come from the caller or person; `restore()` puts back the previous inline values, including any `!important` priority.

## Text-spacing test

```js
import { applyTextSpacingTest } from '@accessibility-devkit/accommodations';

const restore = applyTextSpacingTest(article);
// Inspect clipping, overlap, truncation, and lost controls, then restore.
restore();
```

The override is set on the element and everything inside it, over any spacing the author set there. WCAG 1.4.12 requires content to survive the override. It does not require authors to apply these values by default, so this function never returns a conformance result.

## Reflow

```js
import { findHorizontalOverflow } from '@accessibility-devkit/accommodations';

// At a viewport 320 CSS pixels wide, or 400% zoom on a 1280 pixel window:
for (const { element, overflowPx } of findHorizontalOverflow()) {
  console.log(element, `${overflowPx}px past the edge`);
}
```

The result lists the outermost elements that push the page wider than its viewport, for a review of WCAG 1.4.10. Content inside an element that scrolls sideways is left out. Data tables, maps, and other content that needs two dimensions may scroll, so a result is something to look at, not a failure.

## System preferences

```js
import {
  prefersDarkMode,
  prefersForcedColors,
  prefersHighContrast,
} from '@accessibility-devkit/accommodations';

if (prefersForcedColors()) {
  // The system has replaced the page's colors. Check that focus, selection,
  // and disabled states still show without background color or shadow.
}
```

Each returns `false` outside a browser. Prefer CSS media queries (`forced-colors`, `prefers-contrast`, `prefers-color-scheme`) for styling; these are for behavior that CSS cannot express.

Motion preferences live only in [`@accessibility-devkit/motion`](../motion).

MIT © Luke Steuber.
