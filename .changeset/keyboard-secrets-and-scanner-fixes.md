---
'@accessibility-devkit/accommodations': minor
'@accessibility-devkit/audit': minor
'@accessibility-devkit/cli': minor
'@accessibility-devkit/cognitive': minor
'@accessibility-devkit/components': minor
'@accessibility-devkit/core': minor
'@accessibility-devkit/language': minor
'@accessibility-devkit/media': minor
'@accessibility-devkit/motion': minor
'@accessibility-devkit/motor': minor
'@accessibility-devkit/mcp': patch
---

Fix 57 reproduced defects. The ones that change what callers see:

- `makePointerCancellable` buttons work from the keyboard, switch access and screen readers again.
- `createFieldMemory` never stores passwords, one-time codes, card details, hidden or file inputs, and restores checkboxes, radio buttons and selects.
- `createSessionTimeout` throws a `RangeError` for a timeout that could never warn or would overflow the browser timer, and no longer restarts after it expires.
- Roving tabindex, dialogs and menus follow the ARIA Authoring Practices for disabled items, selected tabs, Escape, Tab, right-to-left and native `<dialog>`. A menu now closes when an item is chosen.
- The scanner accepts wrapped labels, reports unnamed image buttons and image map areas, ignores comments and scripts, and treats a repeated `id` as an error only when something refers to it. A scan of several files names the file on every item.
- `findNearestPassingColor` throws a `RangeError` when no color can pass instead of returning one that fails. `assessTimeLimit` accepts `limitMs` and passes limits longer than 20 hours.
- `@accessibility-devkit/audit` can be imported as an ES module.
