# @accessibility-devkit/cognitive

Utilities for cognitive accessibility: adjustable session timeouts with warnings, redundant-entry memory, accessible-authentication helpers, and an undo controller. These reduce time pressure, memory load, and the cost of mistakes for people with cognitive, learning, or attention-related disabilities.

```bash
npm install @accessibility-devkit/cognitive
```

The helpers reduce common barriers but cannot prove comprehension, recovery, or usable pacing. Complete browser and human testing around the real task.

## Session Timeout (WCAG 2.2.1 / 2.2.6)

### createSessionTimeout

Warns before a session expires and gives the person a way to extend it. Activity—or an explicit `extend()`—restarts the countdown until the session expires; after that only `extend()` starts it again. It throws a `RangeError` if `warnMs` (60 seconds unless set) is not shorter than `idleMs` while `onWarn` is given, or if `idleMs` is longer than a browser timer can hold (about 24.8 days). This helper alone does not establish WCAG 2.2.1 conformance.

```ts
import { createSessionTimeout } from '@accessibility-devkit/cognitive';

const session = createSessionTimeout({
  idleMs: 15 * 60_000,
  warnMs: 2 * 60_000,
  onWarn: () => showExtendDialog(),
  onExpire: () => logout(),
});

// when the person clicks "Stay signed in":
session.extend();
// on unmount:
session.stop();
```

### assessTimeLimit

Evaluates the deterministic policy alternatives separately from the timer implementation.

```ts
import { assessTimeLimit } from '@accessibility-devkit/cognitive';

assessTimeLimit({ warningDurationMs: 20_000, extensionCount: 10 });
```

## Redundant Entry (WCAG 3.3.7)

### createFieldMemory

Remembers what a person entered and restores it, so information already provided in a process is not requested again. Checkboxes, radio buttons and selects are restored along with text. Secrets are never persisted: password fields (also after a "show password" control switches them to text), fields whose `autocomplete` marks a password, one-time code or payment card detail, and hidden and file inputs. Add `data-field-memory="off"` to any other field, or to an element around several, to keep it out of storage too.

A password field stays excluded if the page later renames it or swaps it for a text input under the same name. Each save checks the live fields and their `autocomplete` values. Mark any other sensitive field with `data-field-memory="off"`.

Password exclusions persist across controllers for the same form element, including pending password mutations when `stop()` is called.
Native choice fields and dynamically added password fields in same-origin iframes use the same save, restore, and exclusion behavior.

Call `memory.stop()` when the form is no longer needed. If setup throws, for example when storage cannot be read, the helper removes its observer and listeners before the error reaches the caller.

```ts
import { createFieldMemory } from '@accessibility-devkit/cognitive';

const memory = createFieldMemory(checkoutForm, { storageKey: 'checkout' });
checkoutForm.addEventListener('submit', () => memory.clear());
```

## Accessible Authentication (WCAG 3.3.8)

### allowPaste

Re-enables pasting into a field that wrongly blocks it, so password managers and manual copy keep working. It overrides blockers on the field itself. A handler that cancels paste earlier, in the capture phase on an ancestor or the document, has already run and has to be removed at its source; paste into the field to confirm.

```ts
import { allowPaste } from '@accessibility-devkit/cognitive';

allowPaste(document.querySelector('#one-time-code')!);
```

Paste protection also applies to descendants of editable fields in same-origin iframes when their document or an ancestor is supplied as `root`.

### auditAuthentication

Flags credential fields that block paste with an inline `onpaste` handler or lack an `autocomplete` attribute. A static heuristic — it surfaces things to review, not confirmed failures.

```ts
import { auditAuthentication } from '@accessibility-devkit/cognitive';

auditAuthentication(loginForm).forEach((b) => console.warn(b.issue, b.detail, b.element));
```

## Reversible Actions (WCAG 3.3.4 / 3.3.6)

### createUndoController

A small undo/redo stack for making consequential actions reversible.

```ts
import { createUndoController } from '@accessibility-devkit/cognitive';

const history = createUndoController(initialState);
history.push(nextState);
const previous = history.undo();
const restored = history.redo();
```

## Further reading

W3C's [Making Content Usable for People with Cognitive and Learning Disabilities](https://www.w3.org/TR/coga-usable/) covers design patterns well beyond the WCAG criteria these helpers address.

## License

MIT. Author: Luke Steuber.
