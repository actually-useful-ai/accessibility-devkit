import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AccessibleDialog,
  AccessibleMenu,
  announceToScreenReader,
  createRovingTabindex,
} from './index';

describe('AccessibleMenu', () => {
  let trigger: HTMLButtonElement;
  let menuElement: HTMLDivElement;
  let outsideButton: HTMLButtonElement;
  let menu: AccessibleMenu | undefined;

  beforeEach(() => {
    document.body.innerHTML = `
      <button id="trigger" type="button">Open menu</button>
      <div id="menu"><button role="menuitem" type="button">First item</button></div>
      <button id="outside" type="button">Outside action</button>
    `;
    trigger = document.querySelector<HTMLButtonElement>('#trigger')!;
    menuElement = document.querySelector<HTMLDivElement>('#menu')!;
    outsideButton = document.querySelector<HTMLButtonElement>('#outside')!;
  });

  afterEach(() => {
    menu?.destroy();
    document.body.innerHTML = '';
  });

  it('does not refocus the trigger when an outside click occurs while closed', () => {
    menu = new AccessibleMenu(trigger, menuElement);
    outsideButton.focus();

    outsideButton.click();

    expect(document.activeElement).toBe(outsideButton);
  });

  it('uses the custom item selector when opening the menu', () => {
    menuElement.innerHTML = '<button class="action" type="button">Custom item</button>';
    const customItem = menuElement.querySelector<HTMLButtonElement>('.action')!;
    menu = new AccessibleMenu(trigger, menuElement, '.action');

    menu.open();

    expect(document.activeElement).toBe(customItem);
  });

  it('removes the trigger listener when destroyed', () => {
    menu = new AccessibleMenu(trigger, menuElement);
    menu.destroy();

    trigger.click();

    expect(menu.isOpen()).toBe(false);
  });

  it('removes document listeners when destroyed', () => {
    menu = new AccessibleMenu(trigger, menuElement);
    menu.destroy();
    menu.open();
    outsideButton.focus();

    outsideButton.click();

    expect(menu.isOpen()).toBe(true);
    expect(document.activeElement).toBe(outsideButton);
  });
});

describe('AccessibleDialog', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('removes its document keydown listener when destroyed', () => {
    document.body.innerHTML = '<div id="dialog"><button data-dialog-close>Close</button></div>';
    const element = document.querySelector<HTMLDivElement>('#dialog')!;
    const removeSpy = vi.spyOn(document, 'removeEventListener');

    const dialog = new AccessibleDialog(element);
    dialog.destroy();

    expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
    removeSpy.mockRestore();
  });
});

const key = (target: Element, name: string, init: KeyboardEventInit = {}): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', {
    key: name,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
};
const activeId = (): string => (document.activeElement as HTMLElement).id;
/** The focus trap moves focus on the next task, not at once. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const nextFrame = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => resolve()));

describe('createRovingTabindex', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  const toolbar = (inner: string, attributes = 'role="toolbar"'): HTMLElement => {
    document.body.innerHTML = `<div id="group" ${attributes}>${inner}</div>`;
    return document.querySelector<HTMLElement>('#group')!;
  };
  const tabStops = (group: HTMLElement): string[] =>
    Array.from(group.querySelectorAll('[tabindex="0"]'), (el) => el.id);

  it('skips disabled items and never puts the tab stop on one', () => {
    const group = toolbar(
      '<button id="a" disabled>A</button><button id="b">B</button><button id="c" disabled>C</button><button id="d">D</button>',
    );
    createRovingTabindex(group, 'button');
    expect(tabStops(group)).toEqual(['b']);

    document.querySelector<HTMLElement>('#b')!.focus();
    key(document.activeElement!, 'ArrowRight');
    expect(activeId()).toBe('d');
    key(document.activeElement!, 'Home');
    expect(activeId()).toBe('b');
    expect(tabStops(group)).toEqual(['b']);
  });

  it('keeps aria-disabled items reachable', () => {
    const group = toolbar(
      '<button id="a">A</button><button id="b" aria-disabled="true">B</button>',
    );
    createRovingTabindex(group, 'button');
    document.querySelector<HTMLElement>('#a')!.focus();

    key(document.activeElement!, 'ArrowRight');
    expect(activeId()).toBe('b');
  });

  it('puts back the original tabindex values on destroy', () => {
    const group = toolbar(
      '<div id="a" role="button" tabindex="0">A</div><div id="b" role="button" tabindex="0">B</div><button id="c">C</button>',
    );
    const { destroy } = createRovingTabindex(group, '[role="button"], button');
    expect(document.querySelector('#b')!.getAttribute('tabindex')).toBe('-1');

    destroy();
    expect(document.querySelector('#a')!.getAttribute('tabindex')).toBe('0');
    expect(document.querySelector('#b')!.getAttribute('tabindex')).toBe('0');
    expect(document.querySelector('#c')!.hasAttribute('tabindex')).toBe(false);
  });

  it('swaps Left and Right on a right-to-left page', () => {
    const group = toolbar(
      '<button id="a">A</button><button id="b">B</button>',
      'style="direction: rtl"',
    );
    createRovingTabindex(group, 'button');
    document.querySelector<HTMLElement>('#a')!.focus();

    key(document.activeElement!, 'ArrowLeft');
    expect(activeId()).toBe('b');
    key(document.activeElement!, 'ArrowRight');
    expect(activeId()).toBe('a');
  });

  it('starts on the selected tab and leaves Up and Down alone in a horizontal tab list', () => {
    const group = toolbar(
      '<button id="a" role="tab" aria-selected="false">A</button><button id="b" role="tab" aria-selected="true">B</button>',
      'role="tablist"',
    );
    createRovingTabindex(group, '[role="tab"]');
    expect(tabStops(group)).toEqual(['b']);

    document.querySelector<HTMLElement>('#b')!.focus();
    const down = key(document.activeElement!, 'ArrowDown');
    expect(down.defaultPrevented).toBe(false);
    expect(activeId()).toBe('b');

    group.setAttribute('aria-orientation', 'vertical');
    key(document.activeElement!, 'ArrowDown');
    expect(activeId()).toBe('a');
    expect(key(document.activeElement!, 'ArrowRight').defaultPrevented).toBe(false);
  });

  it('leaves keys pressed with a modifier to the browser', () => {
    const group = toolbar('<button id="a">A</button><button id="b">B</button>');
    createRovingTabindex(group, 'button');
    document.querySelector<HTMLElement>('#a')!.focus();

    expect(key(document.activeElement!, 'ArrowLeft', { altKey: true }).defaultPrevented).toBe(
      false,
    );
    expect(key(document.activeElement!, 'End', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(activeId()).toBe('a');
  });

  it('moves the tab stop to an item that takes focus another way, such as a click', () => {
    const group = toolbar(
      '<button id="a">A</button><button id="b">B</button><button id="c">C</button>',
    );
    createRovingTabindex(group, 'button');

    document.querySelector<HTMLElement>('#c')!.focus();
    expect(tabStops(group)).toEqual(['c']);
  });
});

describe('announceToScreenReader', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('keeps both messages when two are sent in the same frame', async () => {
    announceToScreenReader('3 results found');
    announceToScreenReader('Error: form submission failed', 'assertive');
    await nextFrame();

    const region = document.querySelector('[aria-live]')!;
    expect(Array.from(region.children, (line) => line.textContent)).toEqual([
      '3 results found',
      'Error: form submission failed',
    ]);
    expect(region.getAttribute('aria-live')).toBe('assertive');

    announceToScreenReader('Saved');
    await nextFrame();
    expect(region.textContent).toBe('Saved');
    expect(region.getAttribute('aria-live')).toBe('polite');
  });

  it('puts the region inside an open modal dialog, and back in the page after it closes', async () => {
    document.body.innerHTML = '<div id="d"><button>OK</button></div>';
    const dialog = new AccessibleDialog(document.getElementById('d')!);
    announceToScreenReader('Page loaded');
    await nextFrame();
    expect(document.querySelector('[aria-live]')!.parentElement).toBe(document.body);

    dialog.open();
    announceToScreenReader('Saved');
    await nextFrame();
    const region = document.querySelector('[aria-live]')!;
    expect(region.parentElement).toBe(document.getElementById('d'));
    expect(region.textContent).toBe('Saved');
    expect(document.querySelectorAll('[aria-live]')).toHaveLength(1);

    dialog.close();
    announceToScreenReader('Closed');
    await nextFrame();
    expect(document.querySelector('[aria-live]')!.parentElement).toBe(document.body);
    dialog.destroy();
  });

  it('uses the container it is given', async () => {
    document.body.innerHTML = '<section id="panel"></section>';
    const panel = document.getElementById('panel')!;
    announceToScreenReader('Loaded', 'polite', { container: panel });
    await nextFrame();
    expect(panel.querySelector('[aria-live]')!.textContent).toBe('Loaded');
  });

  it('makes a new region when the page has thrown the old one away', async () => {
    announceToScreenReader('First view loaded');
    await nextFrame();
    document.body.innerHTML = '<main>Second view</main>';

    announceToScreenReader('Second view loaded');
    await nextFrame();

    expect(document.querySelector('[aria-live]')!.textContent).toBe('Second view loaded');
  });
});

describe('AccessibleDialog focus and Escape', () => {
  const dialogs: AccessibleDialog[] = [];
  const make = (element: HTMLElement, options = {}): AccessibleDialog => {
    const dialog = new AccessibleDialog(element, options);
    dialogs.push(dialog);
    return dialog;
  };

  afterEach(() => {
    dialogs.splice(0).forEach((dialog) => dialog.destroy());
    document.body.innerHTML = '';
  });

  it('opens a dialog element', () => {
    document.body.innerHTML = '<dialog id="box"><button id="ok">OK</button></dialog>';
    const element = document.querySelector<HTMLElement>('#box')!;
    const dialog = make(element);

    dialog.open();
    expect(element.hasAttribute('open')).toBe(true);
    expect(dialog.isOpen()).toBe(true);

    dialog.close();
    expect(element.hasAttribute('open')).toBe(false);
  });

  it('opens a dialog that has no controls and focuses the dialog itself', async () => {
    document.body.innerHTML = '<div id="box"><p>Saving</p></div>';
    const element = document.querySelector<HTMLElement>('#box')!;
    const dialog = make(element);

    expect(() => dialog.open()).not.toThrow();
    await settle();
    expect(document.activeElement).toBe(element);
  });

  it('closes only the dialog opened last when Escape is pressed', () => {
    document.body.innerHTML = `
      <div id="confirm"><button id="yes">Yes</button></div>
      <div id="settings"><button id="delete">Delete</button></div>
    `;
    // The inner dialog is created first, so its listener hears Escape first.
    const confirm = make(document.querySelector<HTMLElement>('#confirm')!);
    const settings = make(document.querySelector<HTMLElement>('#settings')!);
    settings.open();
    confirm.open();

    key(document.activeElement!, 'Escape');
    expect(confirm.isOpen()).toBe(false);
    expect(settings.isOpen()).toBe(true);

    key(document.activeElement!, 'Escape');
    expect(settings.isOpen()).toBe(false);
  });

  it('stays open on Escape when closeOnEscape is false, also above a dialog that would close', async () => {
    document.body.innerHTML = `
      <div id="under"><button id="a">A</button></div>
      <div id="top"><button id="b">B</button></div>
    `;
    const under = make(document.querySelector<HTMLElement>('#under')!);
    const top = make(document.querySelector<HTMLElement>('#top')!, { closeOnEscape: false });
    under.open();
    top.open();
    await settle();

    key(document.activeElement!, 'Escape');
    expect(top.isOpen()).toBe(true);
    expect(under.isOpen()).toBe(true);
    // jsdom has no layout, so the trap falls back to the dialog rather than its button.
    expect(document.querySelector('#top')!.contains(document.activeElement)).toBe(true);
  });
});

describe('AccessibleMenu closing', () => {
  let menu: AccessibleMenu | undefined;

  afterEach(() => {
    menu?.destroy();
    document.body.innerHTML = '';
  });

  const build = (items: string): { trigger: HTMLElement; list: HTMLElement } => {
    document.body.innerHTML = `
      <button id="trigger" type="button">Menu</button>
      <div id="list">${items}</div>
      <input id="field" />
    `;
    const trigger = document.querySelector<HTMLElement>('#trigger')!;
    const list = document.querySelector<HTMLElement>('#list')!;
    menu = new AccessibleMenu(trigger, list);
    return { trigger, list };
  };

  it('leaves focus where an outside click put it', () => {
    build('<button id="one" role="menuitem">One</button>');
    menu!.open();
    const field = document.querySelector<HTMLInputElement>('#field')!;

    field.focus();
    field.click();

    expect(menu!.isOpen()).toBe(false);
    expect(document.activeElement).toBe(field);
  });

  it('closes on Tab and hands focus back to the trigger to tab on from', () => {
    const { trigger } = build('<button id="one" role="menuitem">One</button>');
    menu!.open();

    const tab = key(document.activeElement!, 'Tab');

    expect(menu!.isOpen()).toBe(false);
    expect(tab.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('closes after an item is chosen, and turns Enter into a click for items that are not buttons', () => {
    const { trigger } = build(
      '<button id="one" role="menuitem">One</button><div id="two" role="menuitem">Two</div>',
    );
    const chosen = vi.fn();
    document.querySelector('#two')!.addEventListener('click', chosen);

    menu!.open();
    document.querySelector<HTMLElement>('#one')!.click();
    expect(menu!.isOpen()).toBe(false);
    expect(document.activeElement).toBe(trigger);

    menu!.open();
    key(document.querySelector('#two')!, 'Enter');
    expect(chosen).toHaveBeenCalledTimes(1);
    expect(menu!.isOpen()).toBe(false);
  });

  it('opens on the first item that is not disabled', () => {
    build(
      '<button id="one" role="menuitem" disabled>One</button><button id="two" role="menuitem">Two</button>',
    );
    menu!.open();

    expect(activeId()).toBe('two');
  });
});

describe('review fixes', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('does not put the tab stop on a hidden item', () => {
    document.body.innerHTML =
      '<div id="g"><button hidden>A</button><button id="b">B</button></div>';
    const roving = createRovingTabindex(document.getElementById('g')!, 'button');
    expect(document.getElementById('b')!.getAttribute('tabindex')).toBe('0');
    roving.destroy();
  });

  const menuMarkup =
    '<button id="t">Menu</button><div id="m"><div role="menuitem" id="off" aria-disabled="true" tabindex="-1">Off</div><button role="menuitem" id="save" aria-haspopup="false">Save</button></div>';

  it('does not activate a disabled menu item from the keyboard', () => {
    document.body.innerHTML = menuMarkup;
    const menu = new AccessibleMenu(document.getElementById('t')!, document.getElementById('m')!);
    const acted = vi.fn();
    document.getElementById('off')!.addEventListener('click', acted);
    menu.open();
    key(document.getElementById('off')!, 'Enter');
    expect(acted).not.toHaveBeenCalled();
    expect(menu.isOpen()).toBe(true);
    menu.destroy();
  });

  it('closes after an item whose aria-haspopup is false', () => {
    document.body.innerHTML = menuMarkup;
    const menu = new AccessibleMenu(document.getElementById('t')!, document.getElementById('m')!);
    menu.open();
    document.getElementById('save')!.click();
    expect(menu.isOpen()).toBe(false);
    menu.destroy();
  });

  it('closes only the menu when Escape is pressed in a menu inside a dialog', () => {
    document.body.innerHTML = `<div id="d">${menuMarkup}</div>`;
    const dialog = new AccessibleDialog(document.getElementById('d')!);
    const menu = new AccessibleMenu(document.getElementById('t')!, document.getElementById('m')!);
    dialog.open();
    menu.open();
    key(document.getElementById('save')!, 'Escape');
    expect(menu.isOpen()).toBe(false);
    expect(dialog.isOpen()).toBe(true);
    key(document.getElementById('t')!, 'Escape');
    expect(dialog.isOpen()).toBe(false);
    menu.destroy();
    dialog.destroy();
  });
});

describe('dialog and radio fixes', () => {
  it('makes the page behind a custom dialog inert while it is open', () => {
    document.body.innerHTML =
      '<header id="top"><button>Menu</button></header><main><div id="d"><button data-dialog-close>Close</button></div><p id="beside">Text</p></main>';
    const dialog = new AccessibleDialog(document.getElementById('d')!);
    dialog.open();
    expect(document.getElementById('top')!.hasAttribute('inert')).toBe(true);
    expect(document.getElementById('beside')!.hasAttribute('inert')).toBe(true);
    expect(document.querySelector('main')!.hasAttribute('inert')).toBe(false);
    dialog.close();
    expect(document.querySelectorAll('[inert]').length).toBe(0);
    dialog.destroy();
  });

  it('leaves alone anything that was inert already, and restores on destroy', () => {
    document.body.innerHTML = '<aside id="a" inert></aside><div id="d"></div><p id="p"></p>';
    const dialog = new AccessibleDialog(document.getElementById('d')!);
    dialog.open();
    dialog.destroy();
    expect(document.getElementById('a')!.hasAttribute('inert')).toBe(true);
    expect(document.getElementById('p')!.hasAttribute('inert')).toBe(false);
  });

  it('leaves arrow keys on radio buttons to the browser', () => {
    document.body.innerHTML =
      '<div id="g"><input type="radio" name="n" id="r1" checked><input type="radio" name="n" id="r2"></div>';
    const group = document.getElementById('g')!;
    const { destroy } = createRovingTabindex(group, 'input');
    const first = document.getElementById('r1') as HTMLInputElement;
    first.focus();
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      bubbles: true,
      cancelable: true,
    });
    first.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(first);
    destroy();
  });
});

describe('dialog, menu, and focus regressions', () => {
  const cleanups: (() => void)[] = [];
  afterEach(async () => {
    cleanups
      .splice(0)
      .reverse()
      .forEach((cleanup) => cleanup());
    await settle();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });
  const manageDialog = (element: HTMLElement, options = {}) => {
    const dialog = new AccessibleDialog(element, options);
    cleanups.push(() => dialog.destroy());
    return dialog;
  };
  const manageMenu = (
    list: HTMLElement,
    trigger = document.querySelector<HTMLElement>('#trigger')!,
  ) => {
    const menu = new AccessibleMenu(trigger, list);
    cleanups.push(() => menu.destroy());
    return menu;
  };

  it.each(['siblings', 'nested'])(
    'restores inert states for %s closed in either order',
    async (layout) => {
      for (const lowerFirst of [false, true]) {
        document.body.innerHTML = `<button id="trigger">Open</button><aside inert="original"></aside>
          <main inert="container"><div id="a"><button>A</button>${layout === 'nested' ? '<div id="b"><button>B</button></div>' : ''}</div></main>
          ${layout === 'siblings' ? '<section><div id="b" inert="dialog"><button>B</button></div></section>' : ''}`;
        const elements = Array.from(document.body.querySelectorAll('*'));
        const original = elements.map((element) => element.getAttribute('inert'));
        const a = document.getElementById('a')!;
        const b = document.getElementById('b')!;
        const first = manageDialog(a);
        const second = manageDialog(b);
        first.open();
        second.open();
        expect(b.closest('[inert]')).toBeNull();
        expect(document.getElementById('trigger')!.hasAttribute('inert')).toBe(true);
        if (lowerFirst) {
          first.close();
          expect(b.closest('[inert]')).toBeNull();
          expect(b.closest('[hidden]')).toBeNull();
          expect(document.getElementById('trigger')!.hasAttribute('inert')).toBe(true);
          second.close();
        } else {
          second.close();
          expect(a.closest('[inert]')).toBeNull();
          expect(document.getElementById('trigger')!.hasAttribute('inert')).toBe(true);
          first.close();
        }
        expect(elements.map((element) => element.getAttribute('inert'))).toEqual(original);
        first.destroy();
        second.destroy();
        await settle();
      }
    },
  );

  it('removes managed inertness from a live region moved into an open dialog', async () => {
    document.body.innerHTML = '<aside inert="original"></aside><div id="d"></div><main></main>';
    announceToScreenReader('Ready');
    await nextFrame();
    const region = document.querySelector<HTMLElement>('[aria-live]')!;
    const dialog = manageDialog(document.getElementById('d')!);
    dialog.open();
    expect(region.hasAttribute('inert')).toBe(true);
    announceToScreenReader('Saved');
    await nextFrame();
    expect(region.closest('[inert]')).toBeNull();
    dialog.close();
    announceToScreenReader('Closed');
    await nextFrame();
    expect(region.parentElement).toBe(document.body);
    expect(region.hasAttribute('inert')).toBe(false);
    expect(document.querySelectorAll('[inert]')).toHaveLength(1);
    expect(document.querySelector('aside')!.getAttribute('inert')).toBe('original');
  });

  it('closes an open custom dialog on destroy and returns focus once', async () => {
    document.body.innerHTML = '<button id="trigger">Open</button><div id="d"></div>';
    const trigger = document.getElementById('trigger')!;
    const element = document.getElementById('d')!;
    const onClose = vi.fn();
    const dialog = manageDialog(element, { onClose });
    trigger.focus();
    dialog.open();
    await settle();
    dialog.destroy();
    await settle();
    expect(element.hidden).toBe(true);
    expect(element.getAttribute('aria-hidden')).toBe('true');
    expect(document.activeElement).toBe(trigger);
    expect(document.querySelector('[inert]')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    dialog.destroy();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('makes the background inert when showModal throws and traps focus', async () => {
    document.body.innerHTML =
      '<button id="trigger">Open</button><dialog><button id="inside">OK</button></dialog>';
    const element = document.querySelector('dialog')!;
    element.showModal = () => {
      throw new Error('Unavailable');
    };
    const dialog = manageDialog(element);
    dialog.open();
    expect(document.getElementById('trigger')!.hasAttribute('inert')).toBe(true);
    await settle();
    document.getElementById('trigger')!.focus();
    expect(element.contains(document.activeElement)).toBe(true);
    expect(element.getAttribute('aria-modal')).toBe('true');
    dialog.close();
    expect(document.querySelector('[inert]')).toBeNull();
  });

  it('does not add tabindex to native dialogs and focuses a descendant', async () => {
    document.body.innerHTML = '<dialog><button>OK</button></dialog>';
    const element = document.querySelector('dialog')!;
    const dialog = manageDialog(element);
    expect(element.hasAttribute('tabindex')).toBe(false);
    dialog.open();
    await settle();
    expect(document.activeElement).toBe(element.querySelector('button'));
    dialog.destroy();
    expect(element.hasAttribute('tabindex')).toBe(false);
  });

  it('cancels disabled link clicks before item handlers run', () => {
    document.body.innerHTML =
      '<button id="trigger">Open</button><div id="m"><a role="menuitem" aria-disabled="true" href="#destination"><span>Disabled</span></a></div>';
    const list = document.getElementById('m')!;
    const acted = vi.fn();
    const link = list.querySelector('a')!;
    link.addEventListener('click', acted);
    const menu = manageMenu(list);
    menu.open();
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.querySelector('span')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(acted).not.toHaveBeenCalled();
    expect(menu.isOpen()).toBe(true);
  });

  it('uses only vertical arrows in a menu without an explicit orientation', () => {
    document.body.innerHTML =
      '<button id="trigger">Open</button><div id="m"><button role="menuitem">A</button><button role="menuitem">B</button></div>';
    const list = document.getElementById('m')!;
    const menu = manageMenu(list);
    const [a, b] = list.querySelectorAll('button');
    menu.open();
    for (const name of ['ArrowLeft', 'ArrowRight']) {
      expect(key(a, name).defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(a);
    }
    key(a, 'ArrowDown');
    expect(document.activeElement).toBe(b);
    key(b, 'ArrowUp');
    expect(document.activeElement).toBe(a);
  });

  it.each(['hidden', 'inert', 'style="display:none"', 'style="visibility:hidden"'])(
    'skips unavailable menu items on open: %s',
    (attribute) => {
      document.body.innerHTML = `<button id="trigger">Open</button><div id="m"><button role="menuitem" ${attribute}>Hidden</button><button id="visible" role="menuitem">Visible</button></div>`;
      const menu = manageMenu(document.getElementById('m')!);
      menu.open();
      expect(activeId()).toBe('visible');
      expect(document.querySelectorAll('#m [tabindex="0"]')).toHaveLength(1);
    },
  );

  it.each(['display:none', 'visibility:hidden'])(
    'skips CSS-hidden roving items for initialization and movement: %s',
    (style) => {
      document.body.innerHTML = `<div id="g"><button style="${style}" aria-selected="true">Hidden</button><button id="a">A</button><span style="${style}"><button>Hidden child</button></span><button id="b">B</button><button style="${style}">Hidden end</button></div>`;
      const group = document.getElementById('g')!;
      cleanups.push(createRovingTabindex(group, 'button').destroy);
      expect(Array.from(group.querySelectorAll('[tabindex="0"]'), (el) => el.id)).toEqual(['a']);
      document.getElementById('a')!.focus();
      for (const name of ['ArrowRight', 'End', 'ArrowLeft', 'Home']) {
        key(document.activeElement!, name);
        expect(activeId()).toBe(name === 'ArrowRight' || name === 'End' ? 'b' : 'a');
      }
    },
  );

  it('recognizes checked native radios from an iframe and leaves their arrows alone', () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.body.innerHTML =
      '<div><input type="radio" name="choice"><input type="radio" name="choice" checked></div>';
    const group = doc.querySelector('div')!;
    const radios = group.querySelectorAll('input');
    cleanups.push(createRovingTabindex(group, 'input').destroy);
    expect(radios[1].tabIndex).toBe(0);
    radios[1].focus();
    expect(key(radios[1], 'ArrowDown').defaultPrevented).toBe(false);
    expect(doc.activeElement).toBe(radios[1]);
  });

  it('handles iframe menu items and leaves native button activation to the browser', () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.body.innerHTML =
      '<button id="trigger">Open</button><div><button role="menuitem">Native</button><span tabindex="-1" role="menuitem">Custom</span></div>';
    const list = doc.querySelector('div')!;
    const menu = manageMenu(list, doc.querySelector('button')!);
    menu.open();
    expect(key(list.querySelector('button')!, 'Enter').defaultPrevented).toBe(false);
    key(list.querySelector('span')!, 'Enter');
    expect(menu.isOpen()).toBe(false);
  });
});
