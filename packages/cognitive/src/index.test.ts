// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  allowPaste,
  assessTimeLimit,
  auditAuthentication,
  createFieldMemory,
  createSessionTimeout,
  createUndoController,
  type KeyValueStore,
} from './index';

describe('time-limit policy', () => {
  it('exposes deterministic WCAG assessment separately from the timer helper', () => {
    expect(assessTimeLimit({ warningDurationMs: 20_000, extensionCount: 10 })).toMatchObject({
      status: 'passes',
      satisfiedBy: 'extensions',
    });
    expect(assessTimeLimit({ warningDurationMs: 19_999, extensionCount: 10 })).toMatchObject({
      status: 'fails',
    });
  });
});

/** A deterministic in-memory store standing in for sessionStorage. */
function memoryStore(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('session timeout', () => {
  it('warns before expiry and resets the countdown on extend', () => {
    vi.useFakeTimers();
    const onWarn = vi.fn();
    const onExpire = vi.fn();
    const session = createSessionTimeout({
      idleMs: 1000,
      warnMs: 200,
      onWarn,
      onExpire,
      activityEvents: [],
    });

    vi.advanceTimersByTime(800);
    expect(onWarn).toHaveBeenCalledTimes(1);
    expect(onExpire).not.toHaveBeenCalled();

    session.extend(); // person asked for more time
    vi.advanceTimersByTime(800);
    expect(onExpire).not.toHaveBeenCalled();

    vi.advanceTimersByTime(200);
    expect(onExpire).toHaveBeenCalledTimes(1);
    session.stop();
  });

  it('resets when observed activity occurs', () => {
    vi.useFakeTimers();
    const onExpire = vi.fn();
    const session = createSessionTimeout({
      idleMs: 1000,
      onExpire,
      activityEvents: ['pointerdown'],
    });

    vi.advanceTimersByTime(900);
    document.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(900);
    expect(onExpire).not.toHaveBeenCalled();

    vi.advanceTimersByTime(100);
    expect(onExpire).toHaveBeenCalledTimes(1);
    session.stop();
  });
});

describe('session timeout limits', () => {
  it('refuses settings that could never give the warning', () => {
    const start = (idleMs: number, warnMs?: number) => () =>
      createSessionTimeout({ idleMs, warnMs, onWarn: vi.fn(), onExpire: vi.fn() }).stop();

    expect(start(30_000)).toThrow(RangeError); // the default warning is 60 seconds
    expect(start(30_000, 30_000)).toThrow(RangeError);
    expect(start(30_000, 0)).toThrow(RangeError); // warning and expiry at the same moment
    expect(start(30_000, 10_000)).not.toThrow();
    // Without onWarn there is no warning to lose.
    expect(() => createSessionTimeout({ idleMs: 30_000, onExpire: vi.fn() }).stop()).not.toThrow();
  });

  it('refuses an idle time longer than a timer can hold instead of expiring at once', () => {
    const thirtyDays = 30 * 24 * 60 * 60 * 1000;
    expect(() => createSessionTimeout({ idleMs: thirtyDays, onExpire: vi.fn() })).toThrow(
      RangeError,
    );
    expect(() => createSessionTimeout({ idleMs: 0, onExpire: vi.fn() })).toThrow(RangeError);
    expect(() => createSessionTimeout({ idleMs: Number.NaN, onExpire: vi.fn() })).toThrow(
      RangeError,
    );
  });

  it('expires once: later activity does not start a new countdown, extend() does', () => {
    vi.useFakeTimers();
    const onExpire = vi.fn();
    const session = createSessionTimeout({
      idleMs: 1000,
      onExpire,
      activityEvents: ['keydown'],
    });

    vi.advanceTimersByTime(1000);
    expect(onExpire).toHaveBeenCalledTimes(1);

    document.dispatchEvent(new Event('keydown'));
    vi.advanceTimersByTime(5000);
    expect(onExpire).toHaveBeenCalledTimes(1);

    session.extend();
    vi.advanceTimersByTime(1000);
    expect(onExpire).toHaveBeenCalledTimes(2);
    session.stop();
  });
});

describe('field memory (redundant entry)', () => {
  it.each([false, true])(
    'keeps renamed and replaced passwords excluded (revealed: %s)',
    (revealed) => {
      const store = memoryStore();
      document.body.innerHTML =
        '<form><input name="password" type="password" value="secret" /></form>';
      const form = document.querySelector('form')!;
      const memory = createFieldMemory(form, { storageKey: 'rename', storage: store });
      try {
        const password = form.querySelector('input')!;
        if (revealed) {
          password.type = 'text';
          memory.save();
        }
        password.name = 'passphrase';
        const replacement = document.createElement('input');
        replacement.name = 'passphrase';
        replacement.value = password.value;
        password.replaceWith(replacement);
        memory.save();
        expect(JSON.parse(store.getItem('rename')!)).toEqual({});
      } finally {
        memory.stop();
      }
    },
  );

  it.each(['current-password', 'new-password', 'one-time-code', 'cc-number', 'cc-csc'])(
    'checks live autocomplete tokens before saving %s',
    (token) => {
      const store = memoryStore();
      document.body.innerHTML = '<form><input name="entry" value="Ada" /></form>';
      const form = document.querySelector('form')!;
      const memory = createFieldMemory(form, { storageKey: 'live', storage: store });
      try {
        memory.save();
        const field = document.createElement('input');
        field.name = 'renamed';
        field.value = 'secret';
        field.setAttribute('autocomplete', `section-checkout ${token.toUpperCase()}`);
        form.querySelector('input')!.replaceWith(field);
        field.dispatchEvent(new Event('input', { bubbles: true }));
        expect(JSON.parse(store.getItem('live')!)).toEqual({});
      } finally {
        memory.stop();
      }
    },
  );

  it('checks a live password type before saving a renamed field', () => {
    const store = memoryStore();
    document.body.innerHTML = '<form><input name="entry" value="Ada" /></form>';
    const form = document.querySelector('form')!;
    const memory = createFieldMemory(form, { storageKey: 'live', storage: store });
    try {
      memory.save();
      const field = form.querySelector('input')!;
      field.name = 'credential';
      field.type = 'password';
      field.value = 'secret';
      memory.save();
      expect(JSON.parse(store.getItem('live')!)).toEqual({});
    } finally {
      memory.stop();
    }
  });

  it.each(['storage', 'listener'])('cleans up when initialization fails in %s setup', (failure) => {
    const store = memoryStore();
    const writes = vi.spyOn(store, 'setItem');
    document.body.innerHTML = '<form><input name="name" value="Ada" /></form>';
    const form = document.querySelector('form')!;
    const observe = vi.spyOn(MutationObserver.prototype, 'observe');
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const error = new Error('Unavailable');
    if (failure === 'storage') {
      vi.spyOn(store, 'getItem').mockImplementation(() => {
        throw error;
      });
    } else {
      const add = form.addEventListener.bind(form);
      vi.spyOn(form, 'addEventListener').mockImplementation((...args) => {
        add(...args);
        if (args[0] === 'change') throw error;
      });
    }

    expect(() => createFieldMemory(form, { storageKey: 'failed', storage: store })).toThrow(error);
    form.dispatchEvent(new Event('input'));
    form.dispatchEvent(new Event('change'));
    expect(writes).not.toHaveBeenCalled();
    expect(disconnect.mock.contexts).toEqual(observe.mock.contexts);
  });

  it('tracks intermediate password names across delivered mutations and stops observing', async () => {
    const store = memoryStore();
    document.body.innerHTML =
      '<form><input name="password" type="password" value="secret" /></form>';
    const form = document.querySelector('form')!;
    const observe = vi.spyOn(MutationObserver.prototype, 'observe');
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const memory = createFieldMemory(form, { storageKey: 'names', storage: store });
    try {
      const password = form.querySelector('input')!;
      password.type = 'text';
      password.name = 'intermediate';
      password.name = 'final';
      await Promise.resolve();
      form.innerHTML =
        '<input name="intermediate" value="secret" /><input name="final" value="secret" />';
      form.dispatchEvent(new Event('change'));
      expect(JSON.parse(store.getItem('names')!)).toEqual({});
    } finally {
      memory.stop();
    }

    const writes = vi.spyOn(store, 'setItem');
    form.dispatchEvent(new Event('input'));
    form.dispatchEvent(new Event('change'));
    expect(writes).not.toHaveBeenCalled();
    expect(disconnect.mock.contexts).toEqual(observe.mock.contexts);
  });

  it('never stores passwords, one-time codes, card details or hidden values', () => {
    const store = memoryStore();
    document.body.innerHTML = `
      <form id="pay">
        <input name="name" value="Ada" />
        <input name="password" type="password" value="hunter2" />
        <input name="code" autocomplete="one-time-code" value="123456" />
        <input name="card" autocomplete="section-pay CC-Number" value="4111111111111111" />
        <input name="cvc" autocomplete="cc-csc" value="999" />
        <input name="next" autocomplete="new-password" value="correct horse" />
        <input name="token" type="hidden" value="csrf-abc" />
      </form>
    `;
    const form = document.querySelector('form')!;
    const memory = createFieldMemory(form, { storageKey: 'pay', storage: store });

    // A "show password" control switches the field to text.
    form.querySelector<HTMLInputElement>('[name="password"]')!.type = 'text';
    memory.save();

    expect(JSON.parse(store.getItem('pay')!)).toEqual({ name: 'Ada' });
  });

  it('keeps out password fields added or swapped after setup, and fields marked off', () => {
    const store = memoryStore();
    document.body.innerHTML = `
      <form>
        <input name="name" value="Ada" />
        <input name="pin" type="password" value="1234" />
        <div data-field-memory="off"><input name="answer" value="first pet" /></div>
      </form>
    `;
    const form = document.querySelector('form')!;
    const memory = createFieldMemory(form, { storageKey: 'late', storage: store });

    // Added later as a password, then switched to text before anything was typed.
    const late = document.createElement('input');
    late.name = 'passphrase';
    late.type = 'password';
    late.value = 'hunter2';
    form.appendChild(late);
    late.type = 'text';

    // Replaced by a text input with the same name, as some frameworks do.
    const swap = document.createElement('input');
    swap.name = 'pin';
    swap.value = '1234';
    form.querySelector('[name="pin"]')!.replaceWith(swap);

    memory.save();
    expect(JSON.parse(store.getItem('late')!)).toEqual({ name: 'Ada' });
    memory.stop();
  });

  it('restores the other fields when the form has a file input', () => {
    const store = memoryStore();
    store.setItem('f', JSON.stringify({ upload: 'C:\\fakepath\\a.txt', name: 'Ada' }));
    document.body.innerHTML = `<form><input type="file" name="upload" /><input name="name" /></form>`;
    const form = document.querySelector('form')!;

    expect(() => createFieldMemory(form, { storageKey: 'f', storage: store })).not.toThrow();
    expect(form.querySelector<HTMLInputElement>('[name="name"]')!.value).toBe('Ada');
  });

  it('saves and restores checkboxes, radio buttons and selects', () => {
    const store = memoryStore();
    const markup = `
      <form>
        <input type="checkbox" name="news" value="yes" />
        <input type="checkbox" name="topic" value="a" />
        <input type="checkbox" name="topic" value="b" checked />
        <input type="radio" name="plan" value="free" checked />
        <input type="radio" name="plan" value="pro" />
        <select name="country"><option value="US">US</option><option value="CA">CA</option></select>
        <select name="tags" multiple>
          <option value="x">x</option><option value="y">y</option><option value="z">z</option>
        </select>
      </form>
    `;
    document.body.innerHTML = markup;
    let form = document.querySelector('form')!;
    const get = <T extends Element>(selector: string): T => form.querySelector<T>(selector)!;
    const memory = createFieldMemory(form, { storageKey: 'c', storage: store });

    get<HTMLInputElement>('[name="news"]').checked = true;
    get<HTMLInputElement>('[name="topic"][value="a"]').checked = true;
    get<HTMLInputElement>('[name="topic"][value="b"]').checked = false;
    get<HTMLInputElement>('[name="plan"][value="pro"]').checked = true;
    get<HTMLSelectElement>('[name="country"]').value = 'CA';
    get<HTMLOptionElement>('[name="tags"] [value="x"]').selected = true;
    get<HTMLOptionElement>('[name="tags"] [value="z"]').selected = true;
    form.dispatchEvent(new Event('change', { bubbles: true }));
    memory.stop();

    expect(JSON.parse(store.getItem('c')!)).toEqual({
      news: ['yes'],
      topic: ['a'],
      plan: 'pro',
      country: 'CA',
      tags: ['x', 'z'],
    });

    // A reload gives the form its defaults back.
    document.body.innerHTML = markup;
    form = document.querySelector('form')!;
    createFieldMemory(form, { storageKey: 'c', storage: store });

    expect(get<HTMLInputElement>('[name="news"]').checked).toBe(true);
    expect(get<HTMLInputElement>('[name="topic"][value="a"]').checked).toBe(true);
    expect(get<HTMLInputElement>('[name="topic"][value="b"]').checked).toBe(false);
    expect(get<HTMLInputElement>('[name="plan"][value="pro"]').checked).toBe(true);
    expect(get<HTMLSelectElement>('[name="country"]').value).toBe('CA');
    const tags = get<HTMLSelectElement>('[name="tags"]');
    expect(Array.from(tags.selectedOptions, (option) => option.value)).toEqual(['x', 'z']);
  });

  it('restores previously entered values and skips password fields', () => {
    const store = memoryStore();
    store.setItem('checkout', JSON.stringify({ email: 'a@b.co', secret: 'leaked' }));

    document.body.innerHTML = `
      <form id="checkout">
        <input name="email" />
        <input name="secret" type="password" />
      </form>
    `;
    const form = document.querySelector('form')!;
    createFieldMemory(form, { storageKey: 'checkout', storage: store });

    expect(form.querySelector<HTMLInputElement>('[name="email"]')!.value).toBe('a@b.co');
    expect(form.querySelector<HTMLInputElement>('[name="secret"]')!.value).toBe('');
  });

  it('saves on input and clears on demand', () => {
    const store = memoryStore();
    document.body.innerHTML = `<form id="f"><input name="city" /></form>`;
    const form = document.querySelector('form')!;
    const memory = createFieldMemory(form, { storageKey: 'f', storage: store });

    const city = form.querySelector<HTMLInputElement>('[name="city"]')!;
    city.value = 'Portland';
    form.dispatchEvent(new Event('input', { bubbles: true }));
    expect(store.getItem('f')).toContain('Portland');

    memory.clear();
    expect(store.getItem('f')).toBeNull();
  });
});

describe('accessible authentication', () => {
  it('re-enables paste that a field tries to block', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    const siteHandler = vi.fn((e: Event) => e.preventDefault());
    input.addEventListener('paste', siteHandler);

    const stop = allowPaste(input);
    input.dispatchEvent(new Event('paste', { bubbles: true, cancelable: true }));

    // The ancestor capture-phase handler stops propagation before the field's
    // own blocking listener can run.
    expect(siteHandler).not.toHaveBeenCalled();
    stop();
  });

  it('flags paste-blocked and autocomplete-missing credential fields', () => {
    document.body.innerHTML = `
      <form>
        <input type="email" autocomplete="username" />
        <input type="password" data-block-paste="true" />
      </form>
    `;
    const form = document.querySelector('form')!;

    const barriers = auditAuthentication(form);
    const issues = barriers.map((b) => b.issue).sort();

    expect(issues).toEqual(['autocomplete-missing', 'paste-blocked']);
  });
});

describe('paste blocking', () => {
  it('recognises the common inline ways of blocking paste', () => {
    document.body.innerHTML = `
      <form>
        <input id="a" type="password" autocomplete="current-password" onpaste="return false;" />
        <input id="b" type="password" autocomplete="new-password" onpaste="event.preventDefault()" />
        <input id="c" autocomplete="one-time-code" onpaste="return false" />
        <input id="d" type="password" autocomplete="current-password" onpaste="track(event)" />
      </form>
    `;
    const barriers = auditAuthentication(document.querySelector('form')!);

    expect(barriers.map((b) => `${b.element.id}:${b.issue}`)).toEqual([
      'a:paste-blocked',
      'b:paste-blocked',
      'c:paste-blocked',
    ]);
  });
});

describe('undo controller', () => {
  it('walks backward and forward and truncates redo on a new push', () => {
    const history = createUndoController('a');
    history.push('b');
    history.push('c');

    expect(history.undo()).toBe('b');
    expect(history.canRedo()).toBe(true);

    history.push('d'); // diverge — redo history is dropped
    expect(history.canRedo()).toBe(false);
    expect(history.current()).toBe('d');
    expect(history.undo()).toBe('b');
    expect(history.redo()).toBe('d');
  });
});

describe('field memory and iframe regressions', () => {
  it.each([false, true])(
    'keeps password exclusions across controllers, replaced: %s',
    (replace) => {
      const store = memoryStore();
      document.body.innerHTML = '<form><input type="password" name="secret" value="secret"></form>';
      const form = document.querySelector('form')!;
      const first = createFieldMemory(form, { storageKey: 'form', storage: store });
      form.querySelector('input')!.type = 'text';
      first.stop();
      if (replace) form.innerHTML = '<input name="secret" value="secret">';
      const second = createFieldMemory(form, { storageKey: 'form', storage: store });
      try {
        second.save();
        expect(JSON.parse(store.getItem('form')!)).toEqual({});
        const other = document.createElement('form');
        other.innerHTML = '<input name="secret" value="ordinary">';
        const independent = createFieldMemory(other, { storageKey: 'other', storage: store });
        independent.save();
        independent.stop();
        expect(JSON.parse(store.getItem('other')!)).toEqual({ secret: 'ordinary' });
      } finally {
        second.stop();
      }
    },
  );

  it('absorbs pending password mutations before stopping a controller', () => {
    const store = memoryStore();
    document.body.innerHTML = '<form><input name="entry" value="secret"></form>';
    const form = document.querySelector('form')!;
    const first = createFieldMemory(form, { storageKey: 'form', storage: store });
    const input = form.querySelector('input')!;
    input.type = 'password';
    input.type = 'text';
    first.stop();
    const second = createFieldMemory(form, { storageKey: 'form', storage: store });
    try {
      second.save();
      expect(JSON.parse(store.getItem('form')!)).toEqual({});
    } finally {
      second.stop();
    }
  });

  it('saves and restores native choice fields in an iframe', () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    const markup =
      '<form><input type="checkbox" name="check" value="yes"><input type="radio" name="radio" value="a"><input type="radio" name="radio" value="b"><select name="select" multiple><option value="x">X</option><option value="y">Y</option></select></form>';
    doc.body.innerHTML = markup;
    const store = memoryStore();
    store.setItem('frame', JSON.stringify({ check: ['yes'], radio: 'b', select: ['x', 'y'] }));
    const form = doc.querySelector('form')!;
    const memory = createFieldMemory(form, { storageKey: 'frame', storage: store });
    try {
      expect(form.querySelector<HTMLInputElement>('[name="check"]')!.checked).toBe(true);
      expect(form.querySelector<HTMLInputElement>('[value="b"]')!.checked).toBe(true);
      expect(
        Array.from(form.querySelector('select')!.selectedOptions, (option) => option.value),
      ).toEqual(['x', 'y']);
      memory.save();
      expect(JSON.parse(store.getItem('frame')!)).toEqual({
        check: ['yes'],
        radio: 'b',
        select: ['x', 'y'],
      });
    } finally {
      memory.stop();
    }
  });

  it('tracks password nodes added from an iframe before replacement', async () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.body.innerHTML = '<form></form>';
    const form = doc.querySelector('form')!;
    const store = memoryStore();
    const memory = createFieldMemory(form, { storageKey: 'frame', storage: store });
    try {
      form.innerHTML = '<div><input type="password" name="secret" value="secret"></div>';
      await Promise.resolve();
      form.innerHTML = '<input name="secret" value="secret">';
      memory.save();
      expect(JSON.parse(store.getItem('frame')!)).toEqual({});
    } finally {
      memory.stop();
    }
  });

  it('allows paste into an iframe descendant before its blocking handler runs', () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.body.innerHTML = '<div contenteditable="true"><span>Text</span></div>';
    const field = doc.querySelector('div')!;
    const child = doc.querySelector('span')!;
    const blocked = vi.fn((event: Event) => event.preventDefault());
    child.addEventListener('paste', blocked);
    const stop = allowPaste(field, doc);
    try {
      const event = new Event('paste', { bubbles: true, cancelable: true });
      child.dispatchEvent(event);
      expect(blocked).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    } finally {
      stop();
    }
  });
});
