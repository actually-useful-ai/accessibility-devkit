import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDisclosure, createErrorSummary, createTabs, type TabsOptions } from './index';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function key(target: Element, name: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: name,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

function attributes(element: Element): Record<string, string> {
  return Object.fromEntries(Array.from(element.attributes, ({ name, value }) => [name, value]));
}

function disclosureElements() {
  document.body.innerHTML = '<form><button>Details</button><div>More details</div></form>';
  return {
    button: document.querySelector<HTMLButtonElement>('button')!,
    panel: document.querySelector<HTMLElement>('form > div')!,
  };
}

describe('createDisclosure', () => {
  it('starts closed, wires a generated panel ID, and avoids submitting a form', () => {
    const { button, panel } = disclosureElements();
    const submit = vi.fn((event: Event) => event.preventDefault());
    button.form!.addEventListener('submit', submit);
    const disclosure = createDisclosure(button, panel);
    cleanups.push(disclosure.destroy);

    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hasAttribute('hidden')).toBe(true);
    expect(panel.id).not.toBe('');
    expect(button.getAttribute('aria-controls')).toBe(panel.id);
    expect(disclosure.isOpen()).toBe(false);

    button.click();
    expect(disclosure.isOpen()).toBe(true);
    expect(panel.hasAttribute('hidden')).toBe(false);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(submit).not.toHaveBeenCalled();
    button.click();
    expect(disclosure.isOpen()).toBe(false);
  });

  it('supports an initial open state and only calls back after a transition', () => {
    const { button, panel } = disclosureElements();
    panel.hidden = true;
    panel.id = 'details';
    const onToggle = vi.fn((open: boolean) => {
      expect(button.getAttribute('aria-expanded')).toBe(String(open));
      expect(panel.hidden).toBe(!open);
    });
    const disclosure = createDisclosure(button, panel, { initialOpen: true, onToggle });
    cleanups.push(disclosure.destroy);
    expect(panel.hidden).toBe(false);
    expect(panel.id).toBe('details');
    expect(onToggle).not.toHaveBeenCalled();

    disclosure.open();
    disclosure.close();
    disclosure.close();
    disclosure.toggle();
    disclosure.toggle();
    disclosure.open();
    expect(onToggle.mock.calls).toEqual([[false], [true], [false], [true]]);
  });

  it.each(['disabled', 'aria-disabled'])('ignores clicks on a %s button', (name) => {
    const { button, panel } = disclosureElements();
    button.setAttribute(name, name === 'disabled' ? '' : 'true');
    const disclosure = createDisclosure(button, panel);
    cleanups.push(disclosure.destroy);
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(disclosure.isOpen()).toBe(false);
  });

  it.each([false, true])('restores exact attributes with prior markup: %s', (existing) => {
    const { button, panel } = disclosureElements();
    if (existing) {
      button.setAttribute('aria-controls', 'earlier-panel');
      button.setAttribute('aria-expanded', 'true');
      button.setAttribute('type', 'submit');
      panel.setAttribute('id', 'details');
      panel.setAttribute('hidden', 'until-found');
    } else {
      panel.setAttribute('id', '');
    }
    const before = [button, panel].map(attributes);
    const onToggle = vi.fn();
    const disclosure = createDisclosure(button, panel, { onToggle });
    disclosure.open();
    disclosure.destroy();
    disclosure.destroy();
    expect([button, panel].map(attributes)).toEqual(before);

    // Prevent a native form submission after the original button type is restored.
    button.addEventListener('click', (event) => event.preventDefault());
    button.click();
    disclosure.toggle();
    disclosure.close();
    disclosure.open();
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect([button, panel].map(attributes)).toEqual(before);
  });

  it('rejects a non-button without changing its attributes', () => {
    const { panel } = disclosureElements();
    const before = attributes(panel);
    expect(() => createDisclosure(panel as HTMLButtonElement, panel)).toThrow(/button/);
    expect(attributes(panel)).toEqual(before);
  });

  it('leaves native Enter and Space handling intact', () => {
    const { button, panel } = disclosureElements();
    const disclosure = createDisclosure(button, panel);
    cleanups.push(disclosure.destroy);
    expect(key(button, 'Enter').defaultPrevented).toBe(false);
    expect(key(button, ' ').defaultPrevented).toBe(false);
    expect(disclosure.isOpen()).toBe(false);
  });

  it('avoids existing IDs when generating a new panel ID', () => {
    const { button, panel } = disclosureElements();
    const first = createDisclosure(button, panel);
    const number = Number(panel.id.split('-').pop());
    first.destroy();
    const collision = document.createElement('div');
    collision.id = `disclosure-panel-${number + 1}`;
    document.body.appendChild(collision);
    const second = createDisclosure(button, panel);
    cleanups.push(second.destroy);
    expect(panel.id).not.toBe(collision.id);
    expect(document.getElementById(button.getAttribute('aria-controls')!)).toBe(panel);
  });
});

function tabElements(extra = '') {
  document.body.innerHTML = `
    <form>
      <div id="tabs" aria-label="Settings" ${extra}>
        <button aria-controls="one"><span>One</span></button>
        <button data-panel="two">Two</button>
        <button data-panel="three">Three</button>
      </div>
      <section id="one">First panel</section>
      <section id="two" hidden><input aria-label="Name"></section>
      <section id="three" hidden>Third panel</section>
    </form>
  `;
  return {
    tablist: document.querySelector<HTMLElement>('#tabs')!,
    buttons: Array.from(document.querySelectorAll<HTMLButtonElement>('button')),
    panels: Array.from(document.querySelectorAll<HTMLElement>('section')),
  };
}

function manageTabs(tablist: HTMLElement, options?: TabsOptions) {
  const tabs = createTabs(tablist, options);
  cleanups.push(tabs.destroy);
  return tabs;
}

describe('createTabs', () => {
  it('wires roles, labels, generated IDs, selection, and panel tab stops', () => {
    const { tablist, buttons, panels } = tabElements();
    const tabs = manageTabs(tablist);
    expect(tablist.getAttribute('role')).toBe('tablist');
    expect(tablist.getAttribute('aria-label')).toBe('Settings');
    expect(tabs.selectedIndex()).toBe(0);
    expect(buttons.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
    expect(buttons.map((tab) => tab.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    expect(panels.map((panel) => panel.hidden)).toEqual([false, true, true]);
    expect(panels.map((panel) => panel.getAttribute('tabindex'))).toEqual(['0', null, '0']);
    buttons.forEach((tab, i) => {
      expect(tab.getAttribute('role')).toBe('tab');
      expect(tab.type).toBe('button');
      expect(tab.getAttribute('aria-controls')).toBe(panels[i].id);
      expect(panels[i].getAttribute('role')).toBe('tabpanel');
      expect(document.getElementById(panels[i].getAttribute('aria-labelledby')!)).toBe(tab);
    });
    expect(new Set(buttons.map((tab) => tab.id)).size).toBe(3);
  });

  it('starts at the first enabled selected tab and honors an initial index', () => {
    const { tablist, buttons } = tabElements();
    buttons[0].disabled = true;
    buttons[0].setAttribute('aria-selected', 'true');
    buttons[2].id = 'third-tab';
    buttons[2].setAttribute('aria-selected', 'true');
    const marked = manageTabs(tablist);
    expect(marked.selectedIndex()).toBe(2);
    expect(buttons[2].id).toBe('third-tab');
    marked.destroy();
    const explicit = manageTabs(tablist, { initialIndex: 1 });
    expect(explicit.selectedIndex()).toBe(1);
    explicit.destroy();
    const fallback = manageTabs(tablist, { initialIndex: 0 });
    expect(fallback.selectedIndex()).toBe(2);
  });

  it('wraps horizontal arrows and supports Home and End with automatic activation', () => {
    const { tablist, buttons, panels } = tabElements();
    const tabs = manageTabs(tablist);
    buttons[0].focus();
    for (const [name, index] of [
      ['ArrowLeft', 2],
      ['ArrowRight', 0],
      ['ArrowRight', 1],
      ['End', 2],
      ['Home', 0],
    ] as const) {
      expect(key(document.activeElement!, name).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(buttons[index]);
      expect(tabs.selectedIndex()).toBe(index);
      expect(buttons.filter((tab) => tab.tabIndex === 0)).toEqual([buttons[index]]);
      expect(panels.filter((panel) => !panel.hidden)).toEqual([panels[index]]);
    }
    for (const name of ['ArrowUp', 'ArrowDown', 'Tab', 'Escape', 'x']) {
      expect(key(buttons[0], name).defaultPrevented).toBe(false);
    }
  });

  it.each(['dir', 'inherited dir', 'style'])(
    'reverses horizontal arrows for RTL via %s',
    (source) => {
      const { tablist, buttons } = tabElements();
      if (source === 'dir') tablist.dir = 'rtl';
      if (source === 'inherited dir') tablist.parentElement!.dir = 'rtl';
      if (source === 'style') tablist.style.direction = 'rtl';
      const tabs = manageTabs(tablist);
      buttons[0].focus();
      key(buttons[0], 'ArrowLeft');
      expect(tabs.selectedIndex()).toBe(1);
      key(buttons[1], 'ArrowRight');
      expect(document.activeElement).toBe(buttons[0]);
    },
  );

  it('uses vertical arrows regardless of RTL and leaves horizontal arrows alone', () => {
    const { tablist, buttons } = tabElements('aria-orientation="vertical" dir="rtl"');
    const tabs = manageTabs(tablist);
    buttons[0].focus();
    expect(key(buttons[0], 'ArrowRight').defaultPrevented).toBe(false);
    expect(key(buttons[0], 'ArrowLeft').defaultPrevented).toBe(false);
    key(buttons[0], 'ArrowUp');
    expect(tabs.selectedIndex()).toBe(2);
    key(buttons[2], 'ArrowDown');
    expect(tabs.selectedIndex()).toBe(0);
    key(buttons[0], 'ArrowDown');
    expect(document.activeElement).toBe(buttons[1]);
  });

  it.each(['Enter', ' '])(
    'keeps manual focus separate from selection until %s',
    (activationKey) => {
      const { tablist, buttons, panels } = tabElements();
      const tabs = manageTabs(tablist, { activation: 'manual' });
      buttons[0].focus();
      key(buttons[0], 'ArrowRight');
      expect(document.activeElement).toBe(buttons[1]);
      expect(buttons.map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);
      expect(tabs.selectedIndex()).toBe(0);
      expect(panels.map((panel) => panel.hidden)).toEqual([false, true, true]);
      expect(key(buttons[1], activationKey).defaultPrevented).toBe(true);
      expect(tabs.selectedIndex()).toBe(1);
      expect(panels.map((panel) => panel.hidden)).toEqual([true, false, true]);
    },
  );

  it.each(['automatic', 'manual'] as const)(
    'selects nested click targets in %s mode without submitting',
    (activation) => {
      const { tablist, buttons } = tabElements();
      const tabs = manageTabs(tablist, { activation, initialIndex: 2 });
      const submit = vi.fn((event: Event) => event.preventDefault());
      buttons[0].form!.addEventListener('submit', submit);
      buttons[0].querySelector('span')!.click();
      expect(tabs.selectedIndex()).toBe(0);
      expect(document.activeElement).toBe(buttons[0]);
      buttons[1].click();
      expect(tabs.selectedIndex()).toBe(1);
      expect(submit).not.toHaveBeenCalled();
    },
  );

  it.each(['automatic', 'manual'] as const)(
    'follows externally moved focus in %s mode',
    (activation) => {
      const { tablist, buttons } = tabElements();
      const tabs = manageTabs(tablist, { activation });
      buttons[2].focus();
      expect(buttons.map((tab) => tab.tabIndex)).toEqual([-1, -1, 0]);
      expect(tabs.selectedIndex()).toBe(activation === 'automatic' ? 2 : 0);
    },
  );

  it.each(['disabled', 'aria-disabled'])(
    'skips %s tabs for arrows, endpoints, clicks, keys, and select()',
    (name) => {
      const { tablist, buttons } = tabElements();
      buttons[0].setAttribute(name, name === 'disabled' ? '' : 'true');
      buttons[2].setAttribute(name, name === 'disabled' ? '' : 'true');
      const tabs = manageTabs(tablist);
      expect(tabs.selectedIndex()).toBe(1);
      buttons[1].focus();
      for (const name of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) {
        key(buttons[1], name);
        expect(document.activeElement).toBe(buttons[1]);
      }
      buttons[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      key(buttons[0], 'Enter');
      key(buttons[2], ' ');
      tabs.select(0);
      expect(tabs.selectedIndex()).toBe(1);
      expect(buttons.map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);
      buttons[2].removeAttribute(name);
      key(buttons[1], 'ArrowRight');
      expect(tabs.selectedIndex()).toBe(2);
    },
  );

  it('skips disabled tabs between enabled neighbors', () => {
    const { tablist, buttons } = tabElements();
    buttons[1].disabled = true;
    manageTabs(tablist);
    buttons[0].focus();
    key(buttons[0], 'ArrowRight');
    expect(document.activeElement).toBe(buttons[2]);
    key(buttons[2], 'ArrowLeft');
    expect(document.activeElement).toBe(buttons[0]);
  });

  it('moves from a focused tab that becomes disabled to the nearest enabled tab', () => {
    const { tablist, buttons } = tabElements();
    const tabs = manageTabs(tablist);
    buttons[0].focus();
    buttons[0].setAttribute('aria-disabled', 'true');
    key(buttons[0], 'ArrowLeft');
    expect(document.activeElement).toBe(buttons[2]);
    expect(tabs.selectedIndex()).toBe(2);
    key(buttons[2], 'ArrowRight');
    expect(document.activeElement).toBe(buttons[1]);
  });

  it('handles an empty list and a list with every tab disabled', () => {
    const empty = document.createElement('div');
    document.body.appendChild(empty);
    expect(manageTabs(empty).selectedIndex()).toBe(-1);
    const { tablist, buttons, panels } = tabElements();
    buttons.forEach((tab) => (tab.disabled = true));
    const tabs = manageTabs(tablist);
    tabs.select(0);
    expect(tabs.selectedIndex()).toBe(-1);
    expect(buttons.map((tab) => tab.tabIndex)).toEqual([-1, -1, -1]);
    expect(panels.every((panel) => panel.hidden)).toBe(true);
    expect(key(buttons[0], 'Home').defaultPrevented).toBe(false);
  });

  it('selects without moving focus and ignores invalid indices', () => {
    const { tablist, panels } = tabElements();
    const tabs = manageTabs(tablist);
    panels[1].querySelector('input')!.focus();
    const focused = document.activeElement;
    tabs.select(1);
    expect(tabs.selectedIndex()).toBe(1);
    expect(document.activeElement).toBe(focused);
    for (const index of [-1, 3, 0.5, NaN, Infinity]) tabs.select(index);
    expect(tabs.selectedIndex()).toBe(1);
  });

  it.each(['altKey', 'ctrlKey', 'metaKey'])(
    'leaves shortcuts with %s to the browser',
    (modifier) => {
      const { tablist, buttons } = tabElements();
      const tabs = manageTabs(tablist, { activation: 'manual' });
      buttons[1].focus();
      for (const name of ['ArrowRight', 'Home', 'End', 'Enter', ' ']) {
        expect(key(buttons[1], name, { [modifier]: true }).defaultPrevented).toBe(false);
      }
      expect(tabs.selectedIndex()).toBe(0);
      expect(document.activeElement).toBe(buttons[1]);
    },
  );

  it.each([
    ['plain text', '0'],
    ['<button disabled>Disabled</button>', '0'],
    ['<fieldset disabled><input></fieldset>', '0'],
    ['<input type="hidden">', '0'],
    ['<div hidden><button>Hidden</button></div>', '0'],
    ['<div inert><a href="#">Inert</a></div>', '0'],
    ['<div style="display:none"><input></div>', '0'],
    ['<div style="visibility:hidden"><input></div>', '0'],
    ['<button tabindex="-1">Outside tab order</button>', '0'],
    ['<span tabindex="-2">Outside tab order</span>', '0'],
    ['<span contenteditable="false">Text</span>', '0'],
    ['<button>Enabled</button>', null],
    ['<a href="#">Link</a>', null],
    ['<select aria-label="Choice"><option>One</option></select>', null],
    ['<textarea aria-label="Message"></textarea>', null],
    ['<span tabindex="0">Focusable</span>', null],
    ['<span contenteditable="true">Editable</span>', null],
  ])('sets panel tabindex appropriately for %s', (markup, expected) => {
    const { tablist, panels } = tabElements();
    panels[0].innerHTML = markup;
    panels[0].tabIndex = 0;
    manageTabs(tablist);
    expect(panels[0].getAttribute('tabindex')).toBe(expected);
  });

  it('rechecks panel content when selected', () => {
    const { tablist, panels } = tabElements();
    const tabs = manageTabs(tablist);
    panels[0].appendChild(document.createElement('button'));
    tabs.select(0);
    expect(panels[0].hasAttribute('tabindex')).toBe(false);
    panels[1].querySelector('input')!.disabled = true;
    tabs.select(1);
    expect(panels[1].tabIndex).toBe(0);
  });

  it.each(['missing', 'duplicate'])(
    'rejects a %s panel reference before changing markup',
    (problem) => {
      const { tablist, buttons } = tabElements();
      buttons[1].setAttribute('data-panel', problem === 'missing' ? 'absent' : 'one');
      const before = document.body.innerHTML;
      expect(() => createTabs(tablist)).toThrow(/panel/);
      expect(document.body.innerHTML).toBe(before);
    },
  );

  it('leaves children without references and nested controls untouched', () => {
    const { tablist, buttons } = tabElements();
    const unrelated = document.createElement('div');
    unrelated.innerHTML = '<button type="button" data-panel="missing">Other control</button>';
    tablist.appendChild(unrelated);
    const before = unrelated.innerHTML;
    const tabs = manageTabs(tablist);
    unrelated.querySelector('button')!.click();
    expect(key(unrelated.querySelector('button')!, 'ArrowRight').defaultPrevented).toBe(false);
    expect(tabs.selectedIndex()).toBe(0);
    expect(buttons[0].tabIndex).toBe(0);
    expect(unrelated.innerHTML).toBe(before);
  });

  it('restores all attributes and removes listeners on repeated destroy', () => {
    const { tablist, buttons, panels } = tabElements();
    tablist.setAttribute('role', 'group');
    buttons[0].setAttribute('role', 'button');
    buttons[0].setAttribute('tabindex', '2');
    buttons[0].setAttribute('aria-selected', 'false');
    buttons[0].setAttribute('type', 'submit');
    buttons[1].id = 'existing-tab';
    panels[0].setAttribute('role', 'region');
    panels[0].setAttribute('tabindex', '-1');
    panels[0].setAttribute('aria-labelledby', 'earlier-heading');
    panels[1].setAttribute('hidden', 'until-found');
    const elements = [tablist, ...buttons, ...panels];
    const before = elements.map(attributes);
    const tabs = manageTabs(tablist);
    tabs.select(2);
    tabs.destroy();
    tabs.destroy();
    expect(elements.map(attributes)).toEqual(before);

    buttons[0].addEventListener('click', (event) => event.preventDefault());
    buttons[0].click();
    buttons[0].focus();
    expect(key(buttons[0], 'ArrowRight').defaultPrevented).toBe(false);
    tabs.select(1);
    expect(elements.map(attributes)).toEqual(before);
    expect(tabs.selectedIndex()).toBe(2);
  });
});

function errorElements() {
  document.body.innerHTML = `
    <form>
      <label for="email">Email</label>
      <input id="email" aria-describedby="email-hint" aria-invalid="false">
      <span id="email-hint">Use an address I can reply to.</span>
      <label>Name <input name="name"></label>
    </form>
  `;
  return {
    form: document.querySelector<HTMLFormElement>('form')!,
    email: document.querySelector<HTMLInputElement>('#email')!,
    name: document.querySelector<HTMLInputElement>('[name="name"]')!,
  };
}

describe('createErrorSummary', () => {
  it('adds a focused summary containing an alert with a heading and linked list', () => {
    const { form, email, name } = errorElements();
    const errors = createErrorSummary(form);
    cleanups.push(errors.destroy);
    errors.show([
      { field: email, message: 'Enter an email address such as name@example.com.' },
      { field: name, message: 'Enter a name.' },
    ]);

    const region = form.firstElementChild as HTMLElement;
    expect(form.firstElementChild).toBe(region);
    expect(region.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(region);
    const heading = region.querySelector('h2')!;
    expect(heading.textContent).toBe('There is a problem');
    expect(region.hasAttribute('aria-labelledby')).toBe(false);
    expect(heading.parentElement!.getAttribute('role')).toBe('alert');
    const links = Array.from(region.querySelectorAll('ul > li > a'));
    expect(links.map((link) => link.textContent)).toEqual([
      'Enter an email address such as name@example.com.',
      'Enter a name.',
    ]);
    expect(links.map((link) => link.getAttribute('href'))).toEqual([`#${email.id}`, `#${name.id}`]);
    for (const [i, field] of [email, name].entries()) {
      const click = new MouseEvent('click', { bubbles: true, cancelable: true });
      links[i].dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(field);
      expect(field.getAttribute('aria-invalid')).toBe('true');
      const ids = field.getAttribute('aria-describedby')!.split(/\s+/);
      const inline = document.getElementById(ids[ids.length - 1])!;
      expect(inline.textContent).toBe(links[i].textContent);
      expect(field.nextElementSibling).toBe(inline);
    }
    expect(email.getAttribute('aria-describedby')!.split(/\s+/)[0]).toBe('email-hint');
  });

  it('inserts heading and message strings as text without parsing markup', () => {
    const { form, email } = errorElements();
    const heading = '<img src=x onerror="alert(1)"> Check <details>';
    const message = '<script>alert(1)</script> Enter <name> & "address".';
    const errors = createErrorSummary(form, { heading });
    cleanups.push(errors.destroy);
    errors.show([{ field: email, message }]);
    expect(form.querySelector('h2')!.textContent).toBe(heading);
    expect(form.querySelector('a')!.textContent).toBe(message);
    expect(email.nextElementSibling!.textContent).toBe(message);
    expect(form.querySelectorAll('img, script, details')).toHaveLength(0);
  });

  it.each([null, '', '  email-hint\t other-hint  '])(
    'restores exact descriptions (%s) and invalid state on clear',
    (description) => {
      const { form, email, name } = errorElements();
      if (description === null) email.removeAttribute('aria-describedby');
      else email.setAttribute('aria-describedby', description);
      email.setAttribute('aria-invalid', 'grammar');
      name.setAttribute('id', '');
      const fieldsBefore = [email, name].map(attributes);
      const nodesBefore = Array.from(form.querySelectorAll('*'));
      const errors = createErrorSummary(form);
      cleanups.push(errors.destroy);
      errors.show([
        { field: email, message: 'Check the email address.' },
        { field: name, message: 'Enter a name.' },
      ]);
      errors.clear();
      errors.clear();
      expect([email, name].map(attributes)).toEqual(fieldsBefore);
      expect(Array.from(form.querySelectorAll('*'))).toEqual(nodesBefore);
    },
  );

  it('replaces earlier errors and can show again after clear', () => {
    const { form, email, name } = errorElements();
    const errors = createErrorSummary(form);
    cleanups.push(errors.destroy);
    errors.show([{ field: email, message: 'First error.' }]);
    const oldRegion = form.querySelector('[role="alert"]')!;
    const oldInline = email.nextElementSibling!;
    errors.show([{ field: name, message: 'Second error.' }]);
    expect(oldRegion.isConnected).toBe(false);
    expect(oldInline.isConnected).toBe(false);
    expect(email.getAttribute('aria-invalid')).toBe('false');
    expect(email.getAttribute('aria-describedby')).toBe('email-hint');
    expect(form.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(form.querySelectorAll('li')).toHaveLength(1);
    errors.clear();
    expect(name.hasAttribute('id')).toBe(false);
    errors.show([{ field: email, message: 'Third error.' }]);
    expect(form.querySelector('a')!.textContent).toBe('Third error.');
    expect(document.activeElement).toBe(form.firstElementChild);
  });

  it('retains multiple messages for one field and removes both on clear', () => {
    const { form, email } = errorElements();
    const nodesBefore = Array.from(form.querySelectorAll('*'));
    const errors = createErrorSummary(form);
    cleanups.push(errors.destroy);
    errors.show([
      { field: email, message: 'Enter an email address.' },
      { field: email, message: 'Use an address with a domain.' },
    ]);
    const ids = email.getAttribute('aria-describedby')!.split(/\s+/);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
    expect(ids.slice(1).map((id) => document.getElementById(id)!.textContent)).toEqual([
      'Enter an email address.',
      'Use an address with a domain.',
    ]);
    errors.clear();
    expect(email.getAttribute('aria-describedby')).toBe('email-hint');
    expect(Array.from(form.querySelectorAll('*'))).toEqual(nodesBefore);
  });

  it('clears an empty error list without moving focus', () => {
    const { form, email } = errorElements();
    const errors = createErrorSummary(form);
    cleanups.push(errors.destroy);
    email.focus();
    errors.show([]);
    expect(document.activeElement).toBe(email);
    expect(form.querySelector('[role="alert"]')).toBeNull();
    errors.show([{ field: email, message: 'Enter an address.' }]);
    email.focus();
    errors.show([]);
    expect(document.activeElement).toBe(email);
    expect(form.querySelector('[role="alert"]')).toBeNull();
    expect(email.getAttribute('aria-describedby')).toBe('email-hint');
  });

  it.each(['clear', 'destroy'] as const)('removes link listeners on %s', (cleanup) => {
    const { form, email, name } = errorElements();
    const errors = createErrorSummary(form);
    cleanups.push(errors.destroy);
    errors.show([{ field: email, message: 'Enter an address.' }]);
    const link = form.querySelector('a')!;
    errors[cleanup]();
    name.focus();
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(name);
  });

  it('restores markup on destroy and ignores later show calls', () => {
    const { form, email } = errorElements();
    const before = form.innerHTML;
    const errors = createErrorSummary(form);
    errors.show([{ field: email, message: 'Enter an address.' }]);
    errors.destroy();
    errors.destroy();
    errors.show([{ field: email, message: 'Enter an address.' }]);
    expect(form.innerHTML).toBe(before);
  });

  it('keeps simultaneous summaries independent and gives generated content unique IDs', () => {
    const { form, email } = errorElements();
    const otherForm = document.createElement('form');
    const otherField = document.createElement('input');
    otherForm.appendChild(otherField);
    document.body.appendChild(otherForm);
    const first = createErrorSummary(form);
    const second = createErrorSummary(otherForm);
    cleanups.push(first.destroy, second.destroy);
    first.show([{ field: email, message: 'First form.' }]);
    second.show([{ field: otherField, message: 'Second form.' }]);
    const ids = Array.from(document.querySelectorAll('[id]'), (element) => element.id);
    expect(new Set(ids).size).toBe(ids.length);
    first.clear();
    expect(otherField.getAttribute('aria-invalid')).toBe('true');
    expect(otherForm.querySelector('a')!.textContent).toBe('Second form.');
    expect(document.activeElement).toBe(otherForm.firstElementChild);
  });

  it('supports field IDs that need encoding in a link fragment', () => {
    const { form, email } = errorElements();
    email.id = 'contact:email%';
    const errors = createErrorSummary(form);
    cleanups.push(errors.destroy);
    errors.show([{ field: email, message: 'Enter an address.' }]);
    const link = form.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('#contact%3Aemail%25');
    link.click();
    expect(document.activeElement).toBe(email);
  });
});

describe('widget focus regressions', () => {
  it.each(['close', 'toggle'] as const)(
    'returns focus before disclosure %s hides its panel',
    (method) => {
      const { button, panel } = disclosureElements();
      panel.innerHTML = '<input>';
      const disclosure = createDisclosure(button, panel, { initialOpen: true });
      cleanups.push(disclosure.destroy);
      panel.querySelector('input')!.focus();
      let hiddenWhenFocused: boolean | undefined;
      button.addEventListener('focus', () => {
        hiddenWhenFocused = panel.hidden;
      });
      disclosure[method]();
      expect(document.activeElement).toBe(button);
      expect(hiddenWhenFocused).toBe(false);
      expect(panel.hidden).toBe(true);
    },
  );

  it('focuses a fieldset through an error link and restores its tabindex on clear', () => {
    document.body.innerHTML =
      '<form><fieldset><legend>Plan</legend><input type="radio" name="plan"></fieldset></form>';
    const form = document.querySelector('form')!;
    const field = form.querySelector('fieldset')!;
    const before = attributes(field);
    const errors = createErrorSummary(form);
    cleanups.push(errors.destroy);
    errors.show([{ field, message: 'Choose a plan.' }]);
    form.querySelector('a')!.click();
    expect(document.activeElement).toBe(field);
    expect(field.getAttribute('tabindex')).toBe('-1');
    errors.clear();
    expect(attributes(field)).toEqual(before);
  });

  it('focuses an unlabeled outer summary containing an alert with the heading and list', () => {
    const { form, email } = errorElements();
    const errors = createErrorSummary(form);
    cleanups.push(errors.destroy);
    errors.show([{ field: email, message: 'Enter an email address.' }]);
    const outer = form.firstElementChild!;
    expect(outer.tagName).toBe('DIV');
    expect(outer.getAttribute('tabindex')).toBe('-1');
    expect(outer.hasAttribute('role')).toBe(false);
    expect(outer.hasAttribute('aria-labelledby')).toBe(false);
    expect(document.activeElement).toBe(outer);
    const alert = outer.firstElementChild!;
    expect(alert.tagName).toBe('DIV');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(Array.from(alert.children, (child) => child.tagName)).toEqual(['H2', 'UL']);
  });

  it.each(['hidden', 'inert', 'style="display:none"', 'style="visibility:hidden"'])(
    'never selects unavailable tabs or gives them the tab stop: %s',
    (attribute) => {
      const { tablist, buttons } = tabElements();
      const [name, value] = attribute.split('=');
      buttons[0].setAttribute(name, value?.replace(/"/g, '') ?? '');
      buttons[0].setAttribute('aria-selected', 'true');
      const tabs = manageTabs(tablist, { initialIndex: 0 });
      expect(tabs.selectedIndex()).toBe(1);
      expect(buttons.map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);
      tabs.select(0);
      buttons[0].click();
      expect(tabs.selectedIndex()).toBe(1);
      buttons[1].focus();
      key(buttons[1], 'ArrowLeft');
      expect(document.activeElement).toBe(buttons[2]);
      key(buttons[2], 'Home');
      expect(document.activeElement).toBe(buttons[1]);
      expect(buttons[0].tabIndex).toBe(-1);
    },
  );

  it('restores the selected tab stop when manual focus leaves the tablist', () => {
    const { tablist, buttons, panels } = tabElements();
    manageTabs(tablist, { activation: 'manual' });
    buttons[0].focus();
    key(buttons[0], 'ArrowRight');
    expect(buttons.map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);
    panels[0].focus();
    expect(buttons.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
    buttons[2].focus();
    buttons[2].dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    expect(buttons.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
  });

  it('sets up and navigates tabs in a same-origin iframe', () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.body.innerHTML =
      '<div><button data-panel="one">One</button><button data-panel="two">Two</button></div><section id="one">One</section><section id="two">Two</section>';
    const tabs = manageTabs(doc.querySelector('div')!);
    const buttons = doc.querySelectorAll('button');
    expect(tabs.selectedIndex()).toBe(0);
    buttons[0].focus();
    key(buttons[0], 'ArrowRight');
    expect(tabs.selectedIndex()).toBe(1);
    expect(doc.activeElement).toBe(buttons[1]);
  });
});
