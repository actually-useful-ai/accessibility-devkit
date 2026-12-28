# @accessibility-devkit/motion

Reduced-motion behavior, calm scrolling, and flash-frequency screening for browser interfaces.

```bash
npm install @accessibility-devkit/motion
```

## Reduced motion

```js
import { applyMotionPreference, withReducedMotion } from '@accessibility-devkit/motion';

withReducedMotion(
  () => element.animate(slideKeyframes, 300),
  () => element.animate(fadeKeyframes, 0),
);

const stop = applyMotionPreference(hero, {
  animatedClass: 'hero--moving',
  staticClass: 'hero--still',
});
```

`prefersReducedMotion()` is safe outside a browser. `safeScrollIntoView()` switches smooth scrolling to immediate scrolling when reduced motion is requested, including on pages whose CSS sets `scroll-behavior: smooth`.

## Flash-frequency screening

```js
import { createFlashMeter, exceedsFlashFrequencyLimit } from '@accessibility-devkit/motion';

exceedsFlashFrequencyLimit(3.1); // true
const meter = createFlashMeter({ onUnsafe: () => stopAnimation() });
meter.record(); // once per flash
```

Count a flash as WCAG does: a pair of opposing changes in brightness. A light that turns on and off is one flash, so call `record()` once per cycle, not once per change. Counting each change would report twice the real rate.

The name is intentionally narrow. Frequency alone cannot establish flash safety; browser and human review must also cover luminance, affected area, saturated red, and the final animation.

MIT © Luke Steuber.
