# @accessibility-devkit/components

Accessible UI primitives implemented to spec: focus containment, roving tabindex, screen reader announcements, skip links, dialogs, and menus. Framework-agnostic TypeScript.

```bash
npm install @accessibility-devkit/components
```

These primitives supply interaction mechanics, not finished product behavior. Verify labels, focus placement, dismissal, recovery, visual states, and content manually in the browser and with supported assistive technology.

## Primitives

### FocusTrap

Confines keyboard focus to a container element. Essential for modals and off-canvas panels. Focus returns to the trigger element on deactivation.

```ts
import { FocusTrap } from '@accessibility-devkit/components';

const trap = new FocusTrap(document.getElementById('modal')!, {
  initialFocus: '#modal-heading',
  allowOutsideClick: false,
});

openButton.addEventListener('click', () => trap.activate());
closeButton.addEventListener('click', () => trap.deactivate());

// For nested modals, pause the outer trap rather than deactivating it
trap.pause();
trap.unpause();
```

### createRovingTabindex

Implements the roving tabindex pattern for composite widgets (toolbars, radio groups, tab lists, menu items). Arrow keys move focus within the group; Tab exits it entirely.

```ts
import { createRovingTabindex } from '@accessibility-devkit/components';

const { destroy } = createRovingTabindex(document.getElementById('toolbar')!, '[role="button"]');

// Remove event listeners when the component unmounts
destroy();
```

The tab stop starts on the selected or checked item, or else the first item that is not disabled, and follows focus after a click. Natively disabled items are skipped; items with `aria-disabled="true"` stay reachable. Left and Right swap on right-to-left pages. `aria-orientation` on the container limits the arrows to one axis, and a `role="tablist"` without it is treated as horizontal so Up and Down still scroll. Keys pressed with Ctrl, Alt or Meta are left to the browser. `destroy()` puts back each item's original `tabindex`.

### announceToScreenReader

Posts a message to an ARIA live region. Use `'polite'` for non-urgent status updates and `'assertive'` for errors that need immediate attention.

```ts
import { announceToScreenReader } from '@accessibility-devkit/components';

announceToScreenReader('3 results found');
announceToScreenReader('Session expired. Please sign in again.', 'assertive');
```

While a modal dialog is open, the live region moves inside it: the rest of the page is inert there and would not be announced. For a modal this package does not manage, pass `{ container }` as the third argument.

The first call creates the live region; later calls reuse it, and make a new one if the page has removed it. Messages sent in the same frame are announced together, so the second does not replace the first.

### createSkipLink

Creates a visually-hidden skip-to-main-content link that becomes visible on keyboard focus. Insert it as the first child of `<body>`.

```ts
import { createSkipLink } from '@accessibility-devkit/components';

const skip = createSkipLink('main-content', 'Skip to main content');
document.body.insertBefore(skip, document.body.firstChild);
```

### AccessibleDialog

Wraps a `<dialog>` or `role="dialog"` element with focus trapping, ARIA attributes, and Escape-key handling.

```ts
import { AccessibleDialog } from '@accessibility-devkit/components';

const dialog = new AccessibleDialog(document.getElementById('confirm-dialog')!, {
  closeSelector: '[data-dialog-close]',
  closeOnEscape: true,
  onOpen: () => console.log('opened'),
  onClose: () => console.log('closed'),
});

document.getElementById('open-btn')!.addEventListener('click', () => dialog.open());
```

The constructor sets `aria-modal="true"` and `role="dialog"` if not already present, and hides the element until `open()` is called. A `<dialog>` element is shown with `showModal()`. A dialog with nothing focusable inside takes focus itself. Prefer a real `<dialog>`: the browser then makes the rest of the page inert. For any other element, `open()` sets `inert` on everything outside the dialog and `close()` removes it, so a pointer or switch cannot reach the page behind; put the dialog outside any container that must stay usable. `destroy()` on an open dialog closes it first. When dialogs are stacked, Escape closes only the one opened last; with `closeOnEscape: false`, Escape leaves the dialog open and focus inside it.

### AccessibleMenu

Manages a menu button and its menu, following the [menu button pattern](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/): trigger button, arrow-key navigation, Escape to close, and click-outside dismissal.

```ts
import { AccessibleMenu } from '@accessibility-devkit/components';

const menu = new AccessibleMenu(
  document.getElementById('menu-trigger')!,
  document.getElementById('menu-list')!,
  '[role="menuitem"]', // optional selector, this is the default
);

// Remove all listeners when done
menu.destroy();
```

The trigger automatically receives `aria-haspopup="true"` and `aria-expanded` is toggled on open/close. Choosing an item closes the menu and returns focus to the trigger. Tab closes the menu and moves on from the trigger. A click elsewhere closes the menu and leaves focus where the click put it.

## License

MIT. Author: Luke Steuber.
