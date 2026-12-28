/**
 * @module @accessibility-devkit/components
 * Accessible UI primitives: focus traps, roving tabindex, live-region
 * announcements, skip links, dialogs, and menus.
 */

import { createFocusTrap, type FocusTrap as FocusTrapInstance } from 'focus-trap';
import { isVisible } from './visibility';

// ============================================================
// Focus Trap
// ============================================================

export interface FocusTrapOptions {
  /** Element or selector to receive focus when the trap activates. */
  initialFocus?: HTMLElement | string | false;
  /** Whether clicking outside the trap is allowed (default: false). */
  allowOutsideClick?: boolean;
  /**
   * Whether Escape releases the trap (default: true). Set it to false when the
   * surrounding widget decides for itself what Escape does.
   */
  escapeDeactivates?: boolean;
  /**
   * Element to focus when the container has nothing tabbable in it. It must be
   * focusable, for example the container itself with `tabindex="-1"`.
   */
  fallbackFocus?: HTMLElement | string;
}

/**
 * Manages focus containment within a DOM element.
 * Essential for modals, dialogs, and off-canvas panels.
 *
 * @example
 * ```ts
 * const trap = new FocusTrap(document.getElementById('modal')!);
 * trap.activate();
 * // later:
 * trap.deactivate();
 * ```
 */
export class FocusTrap {
  private trap: FocusTrapInstance;

  constructor(element: HTMLElement | string, options: FocusTrapOptions = {}) {
    this.trap = createFocusTrap(element, {
      initialFocus: options.initialFocus as HTMLElement | string | undefined,
      returnFocusOnDeactivate: true,
      allowOutsideClick: options.allowOutsideClick ?? false,
      escapeDeactivates: options.escapeDeactivates ?? true,
      fallbackFocus: options.fallbackFocus,
    });
  }

  /** Activate the trap — focus moves inside and stays there. */
  activate(): void {
    this.trap.activate();
  }

  /** Deactivate the trap — focus returns to the trigger element. */
  deactivate(): void {
    this.trap.deactivate();
  }

  /** Pause the trap without deactivating (e.g. while a nested modal opens). */
  pause(): void {
    this.trap.pause();
  }

  /** Resume a paused trap. */
  unpause(): void {
    this.trap.unpause();
  }
}

// ============================================================
// Roving Tabindex
// ============================================================

/**
 * Creates a roving tabindex pattern for a group of related controls
 * (radio groups, toolbars, menu items, tab lists).
 *
 * Arrow keys move focus within the group; Tab leaves the group entirely.
 *
 * - The tab stop starts on the selected or checked item if there is one, and
 *   otherwise on the first item that is not disabled. It follows focus, so it is
 *   still right after an item is clicked.
 * - Natively disabled items are skipped. Items with `aria-disabled="true"` stay
 *   reachable, so people can discover them.
 * - Left and Right follow the reading direction, so they swap on right-to-left pages.
 * - `aria-orientation` on the container limits the arrows to that axis. A
 *   `role="tablist"` without it is horizontal, which leaves Up and Down free to scroll.
 * - Keys pressed with Ctrl, Alt or Meta are left to the browser.
 *
 * @param container - Parent element containing the managed items
 * @param selector - CSS selector for the focusable items inside the container
 * @returns Object with a `destroy()` method that removes the listeners and
 *   puts back each item's original `tabindex`
 *
 * @example
 * ```ts
 * const { destroy } = createRovingTabindex(toolbar, '[role="button"]');
 * // cleanup:
 * destroy();
 * ```
 */
export function createRovingTabindex(
  container: HTMLElement,
  selector: string,
  options: { orientation?: 'horizontal' | 'vertical' | 'both' } = {},
): { destroy: () => void } {
  const originalTabindex = new Map<HTMLElement, string | null>();

  function getItems(): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>(selector));
  }

  function canFocus(item: HTMLElement): boolean {
    // A hidden or inert item cannot take focus, so it must not hold the tab stop.
    return !item.matches(':disabled') && isVisible(item);
  }

  function setTabStop(stop: HTMLElement | undefined): void {
    for (const item of getItems()) {
      if (!originalTabindex.has(item)) originalTabindex.set(item, item.getAttribute('tabindex'));
      item.setAttribute('tabindex', item === stop && canFocus(item) ? '0' : '-1');
    }
  }

  function focusItem(item: HTMLElement): void {
    setTabStop(item);
    item.focus();
  }

  function isChosen(item: HTMLElement): boolean {
    return (
      item.getAttribute('aria-selected') === 'true' ||
      item.getAttribute('aria-checked') === 'true' ||
      (item.matches('input[type="radio"]') && (item as HTMLInputElement).checked)
    );
  }

  function axis(): 'horizontal' | 'vertical' | 'both' {
    const stated = container.getAttribute('aria-orientation');
    if (stated === 'horizontal' || stated === 'vertical') return stated;
    return (
      options.orientation ?? (container.getAttribute('role') === 'tablist' ? 'horizontal' : 'both')
    );
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const current = container.ownerDocument.activeElement as HTMLElement;
    if (!getItems().includes(current)) return;
    // The browser already moves between radio buttons of one name with the
    // arrow keys and checks the one it lands on. Taking the key over would
    // move focus and leave the old one checked.
    if (current.matches('input[type="radio"]') && e.key.startsWith('Arrow')) return;
    const allItems = getItems();
    const items = allItems.filter(canFocus);
    const index = allItems.indexOf(current);
    const along = axis();
    const forward =
      container.ownerDocument.defaultView?.getComputedStyle(container).direction === 'rtl'
        ? 'ArrowLeft'
        : 'ArrowRight';
    const backward = forward === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft';

    let target: HTMLElement | undefined;
    const key = e.key;
    if (
      (key === forward && along !== 'vertical') ||
      (key === 'ArrowDown' && along !== 'horizontal')
    ) {
      target = items.find((item) => allItems.indexOf(item) > index) ?? items[0];
    } else if (
      (key === backward && along !== 'vertical') ||
      (key === 'ArrowUp' && along !== 'horizontal')
    ) {
      target =
        [...items].reverse().find((item) => allItems.indexOf(item) < index) ??
        items[items.length - 1];
    } else if (key === 'Home') {
      target = items.find(canFocus);
    } else if (key === 'End') {
      target = [...items].reverse().find(canFocus);
    }
    if (!target) return;
    e.preventDefault();
    focusItem(target);
  }

  // Keeps the tab stop on whichever item has focus, however it got there.
  function onFocusIn(e: FocusEvent): void {
    const target = e.target as HTMLElement;
    if (getItems().includes(target) && canFocus(target)) setTabStop(target);
  }

  // Init: one item is tabbable, the rest are not
  const initial = getItems().filter(canFocus);
  setTabStop(initial.find(isChosen) ?? initial[0]);
  container.addEventListener('keydown', onKeyDown);
  container.addEventListener('focusin', onFocusIn);

  return {
    destroy() {
      container.removeEventListener('keydown', onKeyDown);
      container.removeEventListener('focusin', onFocusIn);
      for (const [item, tabindex] of originalTabindex) {
        if (tabindex === null) item.removeAttribute('tabindex');
        else item.setAttribute('tabindex', tabindex);
      }
      originalTabindex.clear();
    },
  };
}

// ============================================================
// Screen Reader Announcements
// ============================================================

/** Escape presses a menu or dialog has already acted on, so one press closes one thing. */
const handledEscapes = new WeakSet<Event>();

const originalInert = new Map<Element, string | null>();

function restoreInert(element: Element): void {
  if (!originalInert.has(element)) return;
  const value = originalInert.get(element)!;
  if (value === null) element.removeAttribute('inert');
  else element.setAttribute('inert', value);
  originalInert.delete(element);
}

function setInert(element: Element, inert: boolean): void {
  if (element.hasAttribute('inert') === inert) return;
  if (!originalInert.has(element)) originalInert.set(element, element.getAttribute('inert'));
  if (inert) element.setAttribute('inert', '');
  else element.removeAttribute('inert');
}

let _liveRegion: HTMLElement | null = null;
let _pendingMessages: string[] = [];
let _pendingPoliteness: 'polite' | 'assertive' = 'polite';
let _frameScheduled = false;

/**
 * Where the live region has to sit to be heard. A modal dialog makes the rest
 * of the page inert, and assistive technology ignores a live region in inert
 * content, so while one is open the region goes inside it.
 */
function announcementHost(): HTMLElement {
  const managed = AccessibleDialog.topmostElement();
  if (managed?.isConnected) return managed;
  try {
    const modals = document.querySelectorAll<HTMLElement>('dialog:modal');
    if (modals.length > 0) return modals[modals.length - 1];
  } catch {
    // The :modal selector is not supported here.
  }
  return document.body;
}

function ensureLiveRegion(container?: HTMLElement): HTMLElement {
  const host = container ?? announcementHost();
  // A page that replaces its body takes the old region with it.
  if (_liveRegion?.isConnected && _liveRegion.parentElement !== host) {
    host.appendChild(_liveRegion);
    restoreInert(_liveRegion);
  }
  if (!_liveRegion || !_liveRegion.isConnected) {
    _liveRegion = document.createElement('div');
    _liveRegion.setAttribute('aria-live', 'polite');
    _liveRegion.setAttribute('aria-atomic', 'true');
    Object.assign(_liveRegion.style, {
      position: 'absolute',
      width: '1px',
      height: '1px',
      margin: '-1px',
      padding: '0',
      overflow: 'hidden',
      clip: 'rect(0,0,0,0)',
      whiteSpace: 'nowrap',
      border: '0',
    });
    host.appendChild(_liveRegion);
  }
  return _liveRegion;
}

/**
 * Sends a message to screen readers via an ARIA live region.
 *
 * @param message - Text to announce
 * @param politeness - 'polite' waits for idle; 'assertive' interrupts immediately
 * @param options - `container` names the element to put the live region in
 *
 * While a modal dialog is open the live region moves inside it, because the
 * rest of the page is inert and would not be announced. Pass `container` when
 * the page uses a modal this package does not know about.
 *
 * Messages sent before the next frame are announced together, in order, so a
 * second call does not wipe out the first. If any of them is assertive, the
 * whole batch is.
 *
 * @example
 * ```ts
 * announceToScreenReader('Item saved successfully');
 * announceToScreenReader('Error: form submission failed', 'assertive');
 * ```
 */
export function announceToScreenReader(
  message: string,
  politeness: 'polite' | 'assertive' = 'polite',
  options: { container?: HTMLElement } = {},
): void {
  const { container } = options;
  const region = ensureLiveRegion(container);
  _pendingMessages.push(message);
  if (_frameScheduled) {
    // A write is already on its way; this message joins it instead of replacing it.
    if (politeness === 'assertive') {
      _pendingPoliteness = politeness;
      region.setAttribute('aria-live', politeness);
    }
    return;
  }
  _frameScheduled = true;
  _pendingPoliteness = politeness;
  region.setAttribute('aria-live', politeness);
  region.textContent = '';
  // Force a DOM mutation so the screen reader registers the change
  requestAnimationFrame(() => {
    const target = ensureLiveRegion(container);
    const messages = _pendingMessages;
    _pendingMessages = [];
    _frameScheduled = false;
    target.setAttribute('aria-live', _pendingPoliteness);
    if (messages.length === 1) {
      target.textContent = messages[0];
      return;
    }
    target.replaceChildren(
      ...messages.map((text) => {
        const line = document.createElement('div');
        line.textContent = text;
        return line;
      }),
    );
  });
}

// ============================================================
// Skip Link
// ============================================================

/**
 * Creates a visually-hidden skip-to-main-content link for keyboard users.
 * The link becomes visible on focus.
 *
 * @param targetId - The `id` of the element to skip to
 * @param text - Link text (default: 'Skip to main content')
 * @returns The anchor element — insert it as the first child of `<body>`
 *
 * @example
 * ```ts
 * document.body.insertBefore(createSkipLink('main-content'), document.body.firstChild);
 * ```
 */
export function createSkipLink(targetId: string, text = 'Skip to main content'): HTMLAnchorElement {
  const link = document.createElement('a');
  link.href = `#${targetId}`;
  link.textContent = text;
  Object.assign(link.style, {
    position: 'absolute',
    top: '-40px',
    left: '0',
    background: '#000000',
    color: '#ffffff',
    padding: '8px 16px',
    zIndex: '9999',
    textDecoration: 'none',
    fontWeight: 'bold',
    transition: 'top 0.15s',
  });
  link.addEventListener('focus', () => {
    link.style.top = '0';
  });
  link.addEventListener('blur', () => {
    link.style.top = '-40px';
  });
  return link;
}

// ============================================================
// Accessible Dialog
// ============================================================

export interface DialogOptions {
  /** CSS selector for the close button inside the dialog element. */
  closeSelector?: string;
  /** Whether pressing Escape closes the dialog (default: true). */
  closeOnEscape?: boolean;
  /** Callback fired when the dialog opens. */
  onOpen?: () => void;
  /** Callback fired when the dialog closes. */
  onClose?: () => void;
}

/**
 * Wraps a `<dialog>` or `role="dialog"` element with focus management,
 * ARIA attributes, and keyboard handling.
 *
 * A `<dialog>` element is shown with `showModal()`. When several dialogs are
 * open, Escape closes only the one opened last. With `closeOnEscape: false`,
 * Escape leaves the dialog open and focus stays inside it. A dialog with
 * nothing focusable in it takes focus itself.
 *
 * @example
 * ```ts
 * const dialog = new AccessibleDialog(document.getElementById('my-dialog')!);
 * document.getElementById('open-btn')!.addEventListener('click', () => dialog.open());
 * ```
 */
export class AccessibleDialog {
  /** Open dialogs, oldest first. Only the last one answers Escape. */
  private static openDialogs: AccessibleDialog[] = [];
  /** Closed ancestors remain rendered until their open descendants close. */
  private static pendingHidden = new Set<HTMLElement>();

  private element: HTMLElement;
  private trap: FocusTrapInstance;
  private opts: Required<DialogOptions>;
  private closeButton: Element | null = null;
  private addedTabindex = false;
  private needsInert = true;
  private returnFocus: HTMLElement | null = null;
  private onDocumentKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !this.isOpen()) return;
    if (handledEscapes.has(event)) return;
    const open = AccessibleDialog.openDialogs;
    if (open.length > 0 && open[open.length - 1] !== this) return;
    handledEscapes.add(event);
    this.close();
  };
  private onCloseClick = (): void => this.close();
  // The keydown listener above decides what Escape does, also for a <dialog>.
  private onNativeCancel = (event: Event): void => event.preventDefault();
  // A <dialog> closed some other way, such as form method="dialog", still tidies up.
  private onNativeClose = (): void => {
    if (this.isOpen()) this.close();
  };

  constructor(element: HTMLElement, options: DialogOptions = {}) {
    this.element = element;
    this.opts = {
      closeSelector: options.closeSelector ?? '[data-dialog-close]',
      closeOnEscape: options.closeOnEscape ?? true,
      onOpen: options.onOpen ?? (() => undefined),
      onClose: options.onClose ?? (() => undefined),
    };
    // The dialog itself is the fallback when it has no controls to focus.
    if (!this.native() && !this.element.hasAttribute('tabindex')) {
      this.element.setAttribute('tabindex', '-1');
      this.addedTabindex = true;
    }
    this.trap = createFocusTrap(element, {
      document: element.ownerDocument,
      escapeDeactivates: false,
      setReturnFocus: () => this.returnFocus ?? false,
      fallbackFocus: () => {
        if (this.native()) {
          const controls = element.querySelectorAll<HTMLElement>(
            'button, input:not([type="hidden"]), select, textarea, a[href], [tabindex], [contenteditable="true"]',
          );
          const first = Array.from(controls).find(
            (control) => !control.matches(':disabled') && isVisible(control),
          );
          if (first) return first;
        }
        return element;
      },
    });
    this.element.setAttribute('aria-modal', 'true');
    if (!this.element.getAttribute('role')) {
      this.element.setAttribute('role', 'dialog');
    }
    if (!this.element.hidden) {
      this.element.hidden = true;
    }
    this.bindEvents();
  }

  private bindEvents(): void {
    if (this.opts.closeOnEscape) {
      this.element.ownerDocument.addEventListener('keydown', this.onDocumentKeyDown);
    }
    this.closeButton = this.element.querySelector(this.opts.closeSelector);
    if (this.closeButton) {
      this.closeButton.addEventListener('click', this.onCloseClick);
    }
    this.element.addEventListener('cancel', this.onNativeCancel);
    this.element.addEventListener('close', this.onNativeClose);
  }

  private native(): HTMLDialogElement | null {
    return this.element.tagName === 'DIALOG' ? (this.element as HTMLDialogElement) : null;
  }

  /** The element of the dialog opened last, if any is open. */
  static topmostElement(): HTMLElement | undefined {
    return AccessibleDialog.openDialogs[AccessibleDialog.openDialogs.length - 1]?.element;
  }

  private untrack(): void {
    AccessibleDialog.openDialogs = AccessibleDialog.openDialogs.filter((item) => item !== this);
  }

  /** Recompute the topmost dialog's background from the original inert attributes. */
  private static updateBackground(): void {
    for (const element of originalInert.keys()) restoreInert(element);
    for (const element of AccessibleDialog.pendingHidden) {
      if (AccessibleDialog.openDialogs.some((dialog) => element.contains(dialog.element))) continue;
      element.hidden = true;
      element.setAttribute('aria-hidden', 'true');
      AccessibleDialog.pendingHidden.delete(element);
    }
    const topmost = new Map<Document, AccessibleDialog>();
    for (const dialog of AccessibleDialog.openDialogs)
      topmost.set(dialog.element.ownerDocument, dialog);
    for (const [document, dialog] of topmost) {
      for (let node: Element | null = dialog.element; node; node = node.parentElement) {
        setInert(node, false);
        if (!dialog.needsInert || node === document.body || node === document.documentElement)
          continue;
        for (const sibling of Array.from(node.parentElement?.children ?? [])) {
          if (sibling === node || ['SCRIPT', 'STYLE', 'LINK', 'TEMPLATE'].includes(sibling.tagName))
            continue;
          setInert(sibling, true);
        }
      }
    }
  }

  /** Returns true if the dialog is currently open. */
  isOpen(): boolean {
    return AccessibleDialog.openDialogs.includes(this);
  }

  /** Open the dialog and trap focus inside it. */
  open(): void {
    if (!this.isOpen())
      this.returnFocus = this.element.ownerDocument.activeElement as HTMLElement | null;
    AccessibleDialog.pendingHidden.delete(this.element);
    this.element.hidden = false;
    this.element.setAttribute('aria-modal', 'true');
    this.element.removeAttribute('aria-hidden');
    // A <dialog> without the open attribute is not rendered.
    const native = this.native();
    if (native && !native.hasAttribute('open')) {
      try {
        native.showModal();
        this.needsInert = false;
      } catch {
        native.setAttribute('open', '');
        this.needsInert = true;
      }
    }
    this.untrack();
    AccessibleDialog.openDialogs.push(this);
    AccessibleDialog.updateBackground();
    this.trap.activate();
    this.opts.onOpen();
  }

  /** Close the dialog and return focus to the trigger. */
  close(): void {
    if (!this.isOpen()) return;
    const wasTopmost = AccessibleDialog.topmostElement() === this.element;
    this.untrack();
    this.element.setAttribute('aria-modal', 'false');
    // A containing element cannot be hidden while a nested dialog is still open.
    if (AccessibleDialog.openDialogs.some((dialog) => this.element.contains(dialog.element))) {
      AccessibleDialog.pendingHidden.add(this.element);
    } else {
      this.element.hidden = true;
      this.element.setAttribute('aria-hidden', 'true');
    }
    for (const dialog of AccessibleDialog.openDialogs) {
      if (this.element.contains(dialog.returnFocus)) dialog.returnFocus = this.returnFocus;
    }
    const native = this.native();
    if (native?.hasAttribute('open')) {
      if (typeof native.close === 'function') native.close();
      else native.removeAttribute('open');
    }
    // Restore the background before returning focus or resuming an earlier trap.
    AccessibleDialog.updateBackground();
    this.trap.deactivate({ returnFocus: wasTopmost });
    this.opts.onClose();
  }

  /** Close the dialog and remove its event listeners and added tabindex. */
  destroy(): void {
    if (this.isOpen()) this.close();
    this.element.ownerDocument.removeEventListener('keydown', this.onDocumentKeyDown);
    this.closeButton?.removeEventListener('click', this.onCloseClick);
    this.element.removeEventListener('cancel', this.onNativeCancel);
    this.element.removeEventListener('close', this.onNativeClose);
    if (this.addedTabindex) this.element.removeAttribute('tabindex');
  }
}

// ============================================================
// Accessible Menu
// ============================================================

/**
 * Manages keyboard navigation and ARIA state for a menu button and its menu.
 * The list gets `role="menu"`, which suits commands. For site navigation use a
 * plain disclosure (a button with `aria-expanded` and a list of links) instead.
 *
 * - Click trigger → toggles menu open/closed
 * - Escape → closes menu, returns focus to trigger
 * - Arrow keys within open menu → roving tabindex navigation
 * - Choosing an item (click, Enter, or Space) → closes menu, returns focus to trigger
 * - Tab → closes menu and moves on from the trigger
 * - Click outside → closes menu and leaves focus where the click put it
 *
 * @example
 * ```ts
 * const menu = new AccessibleMenu(
 *   document.getElementById('menu-trigger')!,
 *   document.getElementById('menu-list')!
 * );
 * ```
 */
export class AccessibleMenu {
  private trigger: HTMLElement;
  private menu: HTMLElement;
  private itemSelector: string;
  private roving: { destroy: () => void } | null = null;
  private onTriggerClick = (): void => this.toggle();
  private onDocumentKeyDown = (event: KeyboardEvent): void => {
    if (!this.isOpen()) return;
    if (event.key === 'Escape') {
      if (handledEscapes.has(event)) return;
      handledEscapes.add(event);
      this.close();
    } else if (event.key === 'Tab') {
      // With focus back on the trigger, the browser tabs onward from there.
      const active = this.menu.ownerDocument.activeElement;
      this.hide(active === this.trigger || this.menu.contains(active));
    }
  };
  private onDocumentClick = (event: MouseEvent): void => {
    const target = event.target as Node;
    if (this.isOpen() && !this.trigger.contains(target) && !this.menu.contains(target)) {
      // The person chose something else; focus belongs there, not on the trigger.
      this.hide(false);
    }
  };
  private itemFor(target: EventTarget | null): HTMLElement | null {
    if (!target || (target as Node).nodeType !== 1) return null;
    const item = (target as Element).closest<HTMLElement>(this.itemSelector);
    return item && this.menu.contains(item) ? item : null;
  }
  private onDisabledClick = (event: MouseEvent): void => {
    const item = this.itemFor(event.target);
    if (item?.getAttribute('aria-disabled') === 'true') {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  private onMenuClick = (event: MouseEvent): void => {
    const item = this.itemFor(event.target);
    if (!item || !this.isOpen()) return;
    const popup = item.getAttribute('aria-haspopup');
    if (popup !== null && popup !== 'false') return;
    this.close();
  };
  private onMenuKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && this.isOpen() && !handledEscapes.has(event)) {
      // Seen here before any dialog around the menu sees it at the document.
      handledEscapes.add(event);
      this.close();
      return;
    }
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const item = this.itemFor(event.target);
    if (!item) return;
    if (item.getAttribute('aria-disabled') === 'true') {
      // A disabled item can hold focus but must not act.
      event.preventDefault();
      return;
    }
    // Buttons, and links on Enter, already turn the key into a click.
    const browserClicks =
      item.tagName === 'BUTTON' ||
      item.tagName === 'INPUT' ||
      (item.tagName === 'A' && item.hasAttribute('href') && event.key === 'Enter');
    if (browserClicks) return;
    event.preventDefault();
    item.click();
  };

  constructor(trigger: HTMLElement, menu: HTMLElement, itemSelector = '[role="menuitem"]') {
    this.trigger = trigger;
    this.menu = menu;
    this.itemSelector = itemSelector;

    this.trigger.setAttribute('aria-haspopup', 'true');
    this.trigger.setAttribute('aria-expanded', 'false');
    this.menu.setAttribute('role', 'menu');
    this.menu.hidden = true;

    this.roving = createRovingTabindex(menu, itemSelector, { orientation: 'vertical' });

    this.trigger.addEventListener('click', this.onTriggerClick);
    this.menu.addEventListener('click', this.onDisabledClick, true);
    this.menu.addEventListener('click', this.onMenuClick);
    this.menu.addEventListener('keydown', this.onMenuKeyDown);
    this.menu.ownerDocument.addEventListener('keydown', this.onDocumentKeyDown);
    this.menu.ownerDocument.addEventListener('click', this.onDocumentClick);
  }

  /** Returns true if the menu is currently visible. */
  isOpen(): boolean {
    return !this.menu.hidden;
  }

  /** Toggle open/closed. */
  toggle(): void {
    if (this.isOpen()) this.close();
    else this.open();
  }

  /** Open the menu and focus the first item that is not disabled. */
  open(): void {
    this.menu.hidden = false;
    this.trigger.setAttribute('aria-expanded', 'true');
    const items = Array.from(this.menu.querySelectorAll<HTMLElement>(this.itemSelector));
    items.find((item) => !item.matches(':disabled') && isVisible(item))?.focus();
  }

  /** Close the menu and return focus to the trigger. */
  close(): void {
    this.hide(true);
  }

  private hide(returnFocus: boolean): void {
    this.menu.hidden = true;
    this.trigger.setAttribute('aria-expanded', 'false');
    if (returnFocus) this.trigger.focus();
  }

  /** Remove all event listeners added by this instance. */
  destroy(): void {
    this.roving?.destroy();
    this.trigger.removeEventListener('click', this.onTriggerClick);
    this.menu.removeEventListener('click', this.onDisabledClick, true);
    this.menu.removeEventListener('click', this.onMenuClick);
    this.menu.removeEventListener('keydown', this.onMenuKeyDown);
    this.menu.ownerDocument.removeEventListener('keydown', this.onDocumentKeyDown);
    this.menu.ownerDocument.removeEventListener('click', this.onDocumentClick);
  }
}
export * from './widgets';
