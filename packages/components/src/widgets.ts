import { isVisible } from './visibility';

/** Options for a disclosure button and its panel. */
export interface DisclosureOptions {
  /** Whether the panel starts open (default: false). */
  initialOpen?: boolean;
  /** Called after a state change, but not during setup. */
  onToggle?: (open: boolean) => void;
}

/** Options for a tab list built from existing tabs and panels. */
export interface TabsOptions {
  /** Whether focus selects a tab, or Enter/Space is required (default: automatic). */
  activation?: 'automatic' | 'manual';
  /** Initial tab index; otherwise the selected markup or first enabled tab is used. */
  initialIndex?: number;
}

/** A field error with a plain-text explanation and, when known, a correction. */
export interface FieldError {
  field: HTMLElement;
  message: string;
}

/** Options for the form error summary. */
export interface ErrorSummaryOptions {
  /** Plain-text heading (default: 'There is a problem'). */
  heading?: string;
}

let nextId = 0;

function uniqueId(document: Document, prefix: string): string {
  let id: string;
  do {
    id = `${prefix}-${++nextId}`;
  } while (document.getElementById(id));
  return id;
}

function attributes() {
  const originals = new Map<HTMLElement, Map<string, string | null>>();
  return {
    set(element: HTMLElement, name: string, value: string | null): void {
      let saved = originals.get(element);
      if (!saved) {
        saved = new Map();
        originals.set(element, saved);
      }
      if (!saved.has(name)) saved.set(name, element.getAttribute(name));
      if (value === null) element.removeAttribute(name);
      else element.setAttribute(name, value);
    },
    restore(): void {
      for (const [element, saved] of originals) {
        for (const [name, value] of saved) {
          if (value === null) element.removeAttribute(name);
          else element.setAttribute(name, value);
        }
      }
      originals.clear();
    },
  };
}

function isDisabled(element: HTMLElement): boolean {
  return element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true';
}

/**
 * Connects a real button to a disclosure panel. Native button activation handles
 * Enter and Space. The panel starts closed unless `initialOpen` is true.
 * `destroy()` removes the click listener and restores every changed attribute.
 */
export function createDisclosure(
  button: HTMLButtonElement,
  panel: HTMLElement,
  options: DisclosureOptions = {},
): { open(): void; close(): void; toggle(): void; isOpen(): boolean; destroy(): void } {
  if (button.tagName !== 'BUTTON') throw new TypeError('A disclosure requires a button element.');
  const saved = attributes();
  let open = options.initialOpen ?? false;
  let destroyed = false;

  if (!panel.id) saved.set(panel, 'id', uniqueId(panel.ownerDocument, 'disclosure-panel'));
  saved.set(button, 'type', 'button');
  saved.set(button, 'aria-controls', panel.id);

  function render(): void {
    saved.set(button, 'aria-expanded', String(open));
    saved.set(panel, 'hidden', open ? null : '');
  }

  function setOpen(value: boolean): void {
    if (destroyed || value === open) return;
    if (!value && panel.contains(panel.ownerDocument.activeElement)) button.focus();
    open = value;
    render();
    options.onToggle?.(open);
  }

  function onClick(): void {
    if (!isDisabled(button)) setOpen(!open);
  }

  render();
  button.addEventListener('click', onClick);
  return {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!open),
    isOpen: () => open,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      button.removeEventListener('click', onClick);
      saved.restore();
    },
  };
}

function hasFocusableContent(panel: HTMLElement): boolean {
  const selector =
    'a[href], area[href], button, input, select, textarea, iframe, object, embed, ' +
    'audio[controls], video[controls], summary, [tabindex], [contenteditable]';
  return Array.from(panel.querySelectorAll<HTMLElement>(selector)).some((element) => {
    if (element.matches(':disabled, input[type="hidden"]')) return false;
    const editable = element.getAttribute('contenteditable');
    const editing = editable === '' || editable === 'true' || editable === 'plaintext-only';
    if (element.tabIndex < 0 && !(editing && !element.hasAttribute('tabindex'))) return false;
    // Ignore the panel's own hidden state: inactive panels will be shown later.
    for (
      let node: HTMLElement | null = element;
      node && node !== panel;
      node = node.parentElement
    ) {
      if (node.hidden || node.hasAttribute('inert')) return false;
      const style = node.ownerDocument.defaultView?.getComputedStyle(node);
      if (style?.display === 'none') return false;
    }
    const visibility = element.ownerDocument.defaultView?.getComputedStyle(element).visibility;
    return visibility !== 'hidden' && visibility !== 'collapse';
  });
}

/**
 * Wires direct children with `aria-controls` or `data-panel` to existing panel IDs.
 * Arrow keys wrap through enabled tabs; Home/End reach the first/last enabled tab.
 * Horizontal arrows follow direction, and vertical lists use Up/Down instead.
 * `select(index)` changes selection without moving focus; invalid or disabled
 * indices are ignored. With no enabled tabs, `selectedIndex()` returns -1.
 * `destroy()` removes listeners and restores all changed attributes.
 */
export function createTabs(
  tablist: HTMLElement,
  options: TabsOptions = {},
): { select(index: number): void; selectedIndex(): number; destroy(): void } {
  const document = tablist.ownerDocument;
  const tabs = Array.from(tablist.children).filter(
    (element): element is HTMLElement =>
      element.nodeType === 1 &&
      (element.hasAttribute('aria-controls') || element.hasAttribute('data-panel')),
  );
  // Validate every reference before changing the existing markup.
  const panels = tabs.map((tab) => {
    const id = tab.getAttribute('aria-controls') || tab.getAttribute('data-panel');
    const panel = id ? document.getElementById(id) : null;
    if (!panel) throw new Error('Each tab must reference an existing panel ID.');
    return panel;
  });
  if (new Set(panels).size !== panels.length) {
    throw new Error('Each tab must reference a different panel.');
  }

  const saved = attributes();
  let selected = -1;
  let destroyed = false;
  const enabled = (index: number): boolean =>
    Number.isInteger(index) && !!tabs[index] && !isDisabled(tabs[index]) && isVisible(tabs[index]);

  function setTabStop(index: number): void {
    tabs.forEach((tab, i) => saved.set(tab, 'tabindex', i === index && enabled(i) ? '0' : '-1'));
  }

  function render(): void {
    tabs.forEach((tab, i) => {
      saved.set(tab, 'aria-selected', String(i === selected));
      saved.set(panels[i], 'hidden', i === selected ? null : '');
      saved.set(panels[i], 'tabindex', hasFocusableContent(panels[i]) ? null : '0');
    });
    setTabStop(selected);
  }

  function select(index: number): void {
    if (destroyed || !enabled(index)) return;
    selected = index;
    render();
  }

  function onFocusIn(event: FocusEvent): void {
    const index = tabs.indexOf(event.target as HTMLElement);
    if (!enabled(index)) return;
    setTabStop(index);
    if (options.activation !== 'manual') select(index);
  }

  function onFocusOut(event: FocusEvent): void {
    if (options.activation === 'manual' && !tablist.contains(event.relatedTarget as Node | null)) {
      setTabStop(selected);
    }
  }

  function onClick(event: MouseEvent): void {
    const index = tabs.findIndex((tab) => tab.contains(event.target as Node));
    if (index < 0) return;
    event.preventDefault();
    if (!enabled(index)) return;
    select(index);
    tabs[index].focus();
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const index = tabs.indexOf(event.target as HTMLElement);
    if (index < 0) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      select(index);
      return;
    }
    const available = tabs.map((_, i) => i).filter(enabled);
    if (available.length === 0) return;
    const vertical = tablist.getAttribute('aria-orientation') === 'vertical';
    const direction =
      document.defaultView?.getComputedStyle(tablist).direction ||
      tablist.closest('[dir]')?.getAttribute('dir');
    const forward = vertical ? 'ArrowDown' : direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    const backward = vertical ? 'ArrowUp' : direction === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
    let target: number | undefined;
    if (event.key === 'Home') target = available[0];
    else if (event.key === 'End') target = available[available.length - 1];
    else if (event.key === forward) target = available.find((i) => i > index) ?? available[0];
    else if (event.key === backward) {
      target = [...available].reverse().find((i) => i < index) ?? available[available.length - 1];
    }
    if (target === undefined) return;
    event.preventDefault();
    setTabStop(target);
    tabs[target].focus();
  }

  const marked = tabs.findIndex(
    (tab, i) => enabled(i) && tab.getAttribute('aria-selected') === 'true',
  );
  selected = enabled(options.initialIndex ?? -1)
    ? options.initialIndex!
    : marked >= 0
      ? marked
      : tabs.findIndex((_, i) => enabled(i));
  saved.set(tablist, 'role', 'tablist');
  tabs.forEach((tab, i) => {
    if (!tab.id) saved.set(tab, 'id', uniqueId(document, 'tab'));
    saved.set(tab, 'role', 'tab');
    saved.set(tab, 'aria-controls', panels[i].id);
    if (tab.tagName === 'BUTTON') saved.set(tab, 'type', 'button');
    saved.set(panels[i], 'role', 'tabpanel');
    saved.set(panels[i], 'aria-labelledby', tab.id);
  });
  render();
  tablist.addEventListener('focusin', onFocusIn);
  tablist.addEventListener('focusout', onFocusOut);
  tablist.addEventListener('click', onClick);
  tablist.addEventListener('keydown', onKeyDown);

  return {
    select,
    selectedIndex: () => selected,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      tablist.removeEventListener('focusin', onFocusIn);
      tablist.removeEventListener('focusout', onFocusOut);
      tablist.removeEventListener('click', onClick);
      tablist.removeEventListener('keydown', onKeyDown);
      saved.restore();
    },
  };
}

/**
 * Presents field errors for WCAG 3.3.1 and 3.3.3. Supply messages that identify
 * each problem and explain how to fix it when a correction is known.
 * `show(errors)` replaces earlier errors, prepends a focusable summary containing an alert to the
 * form, and focuses it. Links focus fields; inline messages extend their existing
 * descriptions. All supplied text is inserted as text, never as HTML.
 * `clear()` removes added content and restores attributes; `destroy()` also ends
 * the helper's lifetime. An empty list clears errors without moving focus.
 */
export function createErrorSummary(
  form: HTMLFormElement,
  options: ErrorSummaryOptions = {},
): { show(errors: readonly FieldError[]): void; clear(): void; destroy(): void } {
  const document = form.ownerDocument;
  const saved = attributes();
  let summary: HTMLElement | null = null;
  let destroyed = false;
  const messages: HTMLElement[] = [];
  const listeners: { link: HTMLAnchorElement; onClick: (event: MouseEvent) => void }[] = [];

  function clear(): void {
    for (const { link, onClick } of listeners) link.removeEventListener('click', onClick);
    listeners.length = 0;
    for (const message of messages) message.remove();
    messages.length = 0;
    summary?.remove();
    summary = null;
    saved.restore();
  }

  function show(errors: readonly FieldError[]): void {
    if (destroyed) return;
    clear();
    if (errors.length === 0) return;

    summary = document.createElement('div');
    summary.setAttribute('tabindex', '-1');
    const heading = document.createElement('h2');
    heading.id = uniqueId(document, 'error-summary-heading');
    heading.textContent = options.heading ?? 'There is a problem';
    const list = document.createElement('ul');
    const alert = document.createElement('div');
    alert.setAttribute('role', 'alert');
    alert.append(heading, list);
    summary.appendChild(alert);

    for (const { field, message } of errors) {
      if (!field.id) saved.set(field, 'id', uniqueId(document, 'error-field'));
      const inline = document.createElement('span');
      inline.id = uniqueId(document, 'field-error');
      inline.textContent = message;
      field.after(inline);
      messages.push(inline);
      saved.set(field, 'aria-invalid', 'true');
      const describedBy = field.getAttribute('aria-describedby');
      saved.set(field, 'aria-describedby', describedBy ? `${describedBy} ${inline.id}` : inline.id);

      const item = document.createElement('li');
      const link = document.createElement('a');
      link.setAttribute('href', `#${encodeURIComponent(field.id)}`);
      link.textContent = message;
      const onClick = (event: MouseEvent): void => {
        event.preventDefault();
        field.focus();
        if (document.activeElement !== field) {
          saved.set(field, 'tabindex', '-1');
          field.focus();
        }
      };
      link.addEventListener('click', onClick);
      listeners.push({ link, onClick });
      item.appendChild(link);
      list.appendChild(item);
    }
    form.prepend(summary);
    summary.focus();
  }

  return {
    show,
    clear,
    destroy() {
      clear();
      destroyed = true;
    },
  };
}
