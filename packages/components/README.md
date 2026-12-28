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

Items hidden by `hidden`, `inert`, `display: none`, or `visibility: hidden`, including through ancestors, are skipped when choosing a focus target or tab stop.
Native radio buttons from same-origin iframes retain their checked tab stop and browser arrow-key handling.

### announceToScreenReader

Posts a message to an ARIA live region. Use `'polite'` for non-urgent status updates and `'assertive'` for errors that need immediate attention.

```ts
import { announceToScreenReader } from '@accessibility-devkit/components';

announceToScreenReader('3 results found');
announceToScreenReader('Session expired. Please sign in again.', 'assertive');
```

While a modal dialog is open, the live region moves inside it: the rest of the page is inert there and would not be announced. For a modal this package does not manage, pass `{ container }` as the third argument.

Moving the live region into a managed dialog removes background inertness applied by that dialog, and closing the dialogs restores the original inert attributes.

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

The constructor sets `aria-modal="true"` and `role="dialog"` if not already present, and hides the element until `open()` is called. A `<dialog>` element is shown with `showModal()`. A custom dialog with nothing focusable inside takes focus itself. Prefer a real `<dialog>`: the browser then makes the rest of the page inert. For any other element, `open()` sets `inert` on everything outside the dialog and `close()` removes it, so a pointer or switch cannot reach the page behind; put the dialog outside any container that must stay usable. `destroy()` on an open dialog closes it first. When dialogs are stacked, Escape closes only the one opened last; with `closeOnEscape: false`, Escape leaves the dialog open and focus inside it.

Stacked sibling and nested dialogs keep the topmost dialog and its ancestors usable, and closing them in either order restores the original inert attributes exactly.
If a containing custom dialog closes first, it remains rendered until its open descendants close.
`destroy()` follows the normal close path, including hiding the dialog, clearing modal state, returning focus, and calling `onClose` once.
If `showModal()` throws, the fallback applies background inertness and a focus trap just as a custom dialog does.
Native `<dialog>` elements receive no added `tabindex`; focus moves to a focusable descendant or stays with the browser's chosen target.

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

Clicks on items with `aria-disabled="true"` are canceled before reaching item handlers, including navigation from links.
Menus default to vertical navigation with Up/Down and Home/End; Left/Right remain untouched unless `aria-orientation="horizontal"` is specified.
Opening skips items hidden by attributes or computed styles, including hidden or inert ancestors.
Menu items supplied from a same-origin iframe retain native button and link activation behavior.

## Disclosures, tabs, and form errors

Follow the [ARIA Authoring Practices](https://www.w3.org/WAI/ARIA/apg/patterns/) disclosure and tabs patterns. Check each with a keyboard and a screen reader in the page where it is used.

### createDisclosure

Use a real button so Enter and Space keep their native behavior. The helper sets `aria-expanded`, connects `aria-controls` to the panel, and uses
the panel's `hidden` attribute. It supplies a panel ID when needed and sets the
button's type to `button` so opening the panel does not submit a surrounding form.

```ts
import { createDisclosure } from '@accessibility-devkit/components';

const disclosure = createDisclosure(
  document.querySelector<HTMLButtonElement>('#details-button')!,
  document.getElementById('details-panel')!,
  { initialOpen: false, onToggle: (open) => console.log(open) },
);

disclosure.open();
disclosure.close();
disclosure.toggle();
disclosure.isOpen();
disclosure.destroy();
```

Omit the options to start closed. `onToggle` runs once per state change,
after the attributes update, and does not run during setup. `destroy()` restores
every changed attribute, including any generated ID and the earlier button type.

Closing or toggling a disclosure closed returns focus to its button before hiding the panel when focus is inside it.

### createTabs

The tab list needs direct children with `aria-controls` or `data-panel` pointing to unique,
existing panel IDs, plus an accessible name on the tab list.

```html
<div id="account-tabs" aria-label="Account settings">
  <button data-panel="profile-panel">Profile</button>
  <button data-panel="privacy-panel">Privacy</button>
</div>
<section id="profile-panel">Profile details</section>
<section id="privacy-panel" hidden>Privacy details</section>
```

```ts
import { createTabs } from '@accessibility-devkit/components';

const tabs = createTabs(document.getElementById('account-tabs')!, {
  activation: 'manual',
  initialIndex: 0,
});

tabs.select(1);
tabs.selectedIndex();
tabs.destroy();
```

Leave out `activation` for automatic selection on focus. With `'manual'`, arrows move
focus and Enter or Space selects; clicking selects in either mode. Horizontal lists
use Left/Right, reversed for `dir="rtl"`; `aria-orientation="vertical"` uses Up/Down.
Navigation wraps, Home/End reach the first/last enabled tab, and Tab leaves the list.
Native disabled tabs and `aria-disabled="true"` tabs are skipped. Modified shortcuts
with Ctrl, Alt, or Meta keep their browser behavior.

Pass `initialIndex` to choose the starting tab; otherwise the helper uses the first enabled tab with
`aria-selected="true"`, then the first enabled tab. Indices count the managed children,
including disabled tabs. `select()` leaves focus in place and ignores invalid or
disabled indices. With no enabled tabs, `selectedIndex()` is `-1` and all panels are
hidden. Missing or repeated panel references throw before changing attributes.

Hidden or inert tabs, including those hidden by computed styles or ancestors, cannot be selected or receive the tab stop.
In manual mode, focus leaving the tab list restores the tab stop to the selected tab.
Tab lists supplied from same-origin iframes use their own document's elements and focus state.

The helper assigns roles, labels, selection, visibility, and one tab stop.
Panels receive `tabindex="0"` only when they lack visible, enabled content in the
keyboard tab order. Panel focusability is checked during setup and selection.
`destroy()` restores all changed attributes and removes listeners. Create the
helper again after adding or removing tabs or changing their panel references.

### createErrorSummary

Messages should identify each problem and explain the correction when known
(WCAG 3.3.1 and 3.3.3). The helper presents them; the page's own validation
decides which fields need them.

```ts
import { createErrorSummary } from '@accessibility-devkit/components';

const errors = createErrorSummary(document.querySelector<HTMLFormElement>('#signup')!, {
  heading: 'Check these details',
});

errors.show([
  {
    field: document.getElementById('email')!,
    message: 'Enter an email address such as name@example.com.',
  },
]);

errors.clear();
errors.destroy();
```

Call `show()` after validation. It replaces earlier errors and inserts an outer
`<div tabindex="-1">` containing a `<div role="alert">` with the heading and linked
list at the start of the form. Focus moves to the outer div, which has no `role`
or `aria-labelledby`, following the GOV.UK Design System error-summary structure.
Links to fields that cannot take focus add `tabindex="-1"` before focusing them, and `clear()` restores the original attribute.
Each link focuses its field. Inline messages are added beside the fields, which
receive `aria-invalid="true"` and extra `aria-describedby` references. Headings and
messages are plain text, including any characters that look like HTML.

Call `clear()` when the errors no longer apply. It removes the summary, inline
messages, and listeners, and restores prior field IDs, invalid states, and exact
description values. `show([])` also clears without moving focus. `destroy()` clears
and ends the helper's lifetime; `show()` can be used again after `clear()`.

## License

MIT. Author: Luke Steuber.
