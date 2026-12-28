/**
 * @module @accessibility-devkit/cognitive
 * Utilities for cognitive accessibility: adjustable session timeouts with
 * warnings, redundant-entry memory, accessible-authentication helpers, and an
 * undo controller for reversible actions. These reduce time pressure, memory
 * load, and the cost of mistakes for people with cognitive, learning, or
 * attention-related disabilities.
 */

export {
  assessTimeLimit,
  type TimeLimitAssessment,
  type TimeLimitPolicy,
} from '@accessibility-devkit/core';

// ============================================================
// Session Timeout (WCAG 2.2.1 Timing Adjustable, 2.2.6 Timeouts)
// ============================================================

export interface SessionTimeoutOptions {
  /**
   * Total idle time before the session expires, in milliseconds. Must be more
   * than zero and no more than 2,147,483,647 (about 24.8 days), the longest
   * delay a browser timer can hold.
   */
  idleMs: number;
  /**
   * How long before expiry to fire `onWarn`, in milliseconds (default 60000).
   * When `onWarn` is given this must be shorter than `idleMs`.
   */
  warnMs?: number;
  /** Called `warnMs` before expiry, so the UI can offer more time. */
  onWarn?: () => void;
  /** Called when the idle period elapses without an extension. */
  onExpire: () => void;
  /**
   * DOM events that count as activity and reset the timer. Pass an empty array
   * to disable automatic reset and drive it only with `extend()`.
   * Default: `['pointerdown', 'keydown']`.
   */
  activityEvents?: string[];
  /** Target that activity is observed on (default `document`). */
  target?: EventTarget;
}

/** Controls a running session-timeout watcher. */
export interface SessionTimeout {
  /** Reset the countdown, e.g. when the person asks for more time. */
  extend: () => void;
  /** Stop the watcher and remove its activity listeners. */
  stop: () => void;
}

/** The longest delay `setTimeout` can hold; longer values overflow and fire at once. */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * Warns before a session times out and gives the person a way to extend it.
 * This is an implementation helper, not proof of WCAG 2.2.1 conformance; use
 * `assessTimeLimit()` to evaluate the deterministic policy boundaries. Any
 * activity in `activityEvents` — or an explicit `extend()` — restarts the countdown.
 * Once the session has expired, activity no longer restarts it; only `extend()` does.
 *
 * Throws a `RangeError` when `idleMs` is outside the range a timer can hold, or
 * when `onWarn` is given but `warnMs` leaves no time before expiry to warn in.
 *
 * @param options - Timing, callbacks, and activity configuration
 * @returns A controller with `extend()` and `stop()`
 *
 * @example
 * ```ts
 * const session = createSessionTimeout({
 *   idleMs: 15 * 60_000,
 *   warnMs: 2 * 60_000,
 *   onWarn: () => showExtendDialog(),
 *   onExpire: () => logout(),
 * });
 * // when the person clicks "Stay signed in":
 * session.extend();
 * ```
 */
export function createSessionTimeout(options: SessionTimeoutOptions): SessionTimeout {
  const warnMs = options.warnMs ?? 60_000;
  const activityEvents = options.activityEvents ?? ['pointerdown', 'keydown'];
  const target = options.target ?? document;

  if (!Number.isFinite(options.idleMs) || options.idleMs <= 0 || options.idleMs > MAX_TIMER_MS) {
    throw new RangeError(`idleMs must be more than 0 and at most ${MAX_TIMER_MS} milliseconds.`);
  }
  if (options.onWarn && !(warnMs > 0 && warnMs < options.idleMs)) {
    throw new RangeError(
      `warnMs (${warnMs}) must be shorter than idleMs (${options.idleMs}), or the warning can never be given.`,
    );
  }

  let expired = false;
  let warnTimer: ReturnType<typeof setTimeout> | null = null;
  let expireTimer: ReturnType<typeof setTimeout> | null = null;

  const clear = (): void => {
    if (warnTimer !== null) clearTimeout(warnTimer);
    if (expireTimer !== null) clearTimeout(expireTimer);
    warnTimer = null;
    expireTimer = null;
  };

  const schedule = (): void => {
    clear();
    expired = false;
    if (options.onWarn) {
      warnTimer = setTimeout(() => options.onWarn?.(), options.idleMs - warnMs);
    }
    expireTimer = setTimeout(() => {
      clear();
      expired = true;
      options.onExpire();
    }, options.idleMs);
  };

  const onActivity = (): void => {
    if (!expired) schedule();
  };
  for (const event of activityEvents) {
    target.addEventListener(event, onActivity);
  }

  schedule();

  return {
    extend: schedule,
    stop: () => {
      clear();
      for (const event of activityEvents) {
        target.removeEventListener(event, onActivity);
      }
    },
  };
}

// ============================================================
// Redundant Entry (WCAG 3.3.7)
// ============================================================

/** Minimal synchronous key/value store, compatible with `localStorage`. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface FieldMemoryOptions {
  /** Storage key under which the form's values are saved. */
  storageKey?: string;
  /** Where to persist values (default `sessionStorage`). */
  storage?: KeyValueStore;
}

/** Controls a form's field-memory persistence. */
export interface FieldMemory {
  /** Persist the current field values immediately. */
  save: () => void;
  /** Remove the stored values, e.g. after a successful submit. */
  clear: () => void;
  /** Stop listening for input and remove the handler. */
  stop: () => void;
}

/** Input types that hold nothing a person typed, or that a script may not fill in. */
const UNREMEMBERED_TYPES = new Set([
  'password',
  'hidden',
  'file',
  'submit',
  'reset',
  'button',
  'image',
]);

/** `autocomplete` tokens that mark a secret: passwords, one-time codes, and payment card details. */
const SECRET_AUTOCOMPLETE = new Set([
  'current-password',
  'new-password',
  'one-time-code',
  'cc-number',
  'cc-csc',
  'cc-exp',
  'cc-exp-month',
  'cc-exp-year',
]);

type RememberedField = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

const passwordHistory = new WeakMap<
  HTMLFormElement,
  { everPassword: WeakSet<Element>; passwordNames: Set<string> }
>();

function isInput(field: RememberedField): field is HTMLInputElement {
  return field.tagName === 'INPUT';
}

function isSelect(field: RememberedField): field is HTMLSelectElement {
  return field.tagName === 'SELECT';
}

/**
 * Remembers what a person has entered into a form and restores it, so information
 * already provided in a process is not requested again (WCAG 3.3.7). Values are
 * keyed by field `name`, saved on input, and restored on setup. Text fields are
 * restored only when empty; checkboxes, radio buttons and selects return to the
 * saved choice.
 *
 * Secrets are never stored: password fields (including one switched to text by
 * a "show password" control), fields whose `autocomplete` marks a password,
 * one-time code or payment card detail, and hidden and file inputs. Mark any
 * other field, or a wrapper around several, with `data-field-memory="off"` to
 * keep it out of storage as well.
 *
 * @param form - The form whose named fields should be remembered
 * @param options - Storage key and backing store
 * @returns A controller with `save()`, `clear()`, and `stop()`
 *
 * @example
 * ```ts
 * const memory = createFieldMemory(checkoutForm, { storageKey: 'checkout' });
 * form.addEventListener('submit', () => memory.clear());
 * ```
 */
export function createFieldMemory(
  form: HTMLFormElement,
  options: FieldMemoryOptions = {},
): FieldMemory {
  const storageKey = options.storageKey ?? `field-memory:${form.id || form.name || 'form'}`;
  const storage = options.storage ?? sessionStorage;

  // A password field stays excluded after a "show password" control changes its
  // type, or after a framework replaces it with a text input of the same name.
  let history = passwordHistory.get(form);
  if (!history) {
    history = { everPassword: new WeakSet<Element>(), passwordNames: new Set<string>() };
    passwordHistory.set(form, history);
  }
  const { everPassword, passwordNames } = history;
  const markPassword = (el: Element): void => {
    everPassword.add(el);
    const name = el.getAttribute('name');
    if (name) passwordNames.add(name);
  };
  const notePasswords = (root: ParentNode): void => {
    root.querySelectorAll('input[type="password" i]').forEach(markPassword);
  };
  const absorb = (records: MutationRecord[]): void => {
    for (const record of records) {
      if (record.type === 'attributes') {
        const el = record.target as Element;
        if (
          everPassword.has(el) ||
          el.matches('input[type="password" i]') ||
          (record.attributeName === 'type' && record.oldValue?.toLowerCase() === 'password') ||
          (record.attributeName === 'name' && passwordNames.has(record.oldValue ?? ''))
        ) {
          markPassword(el);
          if (record.attributeName === 'name' && record.oldValue) {
            passwordNames.add(record.oldValue);
          }
        }
      } else {
        record.addedNodes.forEach((node) => {
          if (node.nodeType !== 1) return;
          const element = node as Element;
          if (element.matches('input[type="password" i]')) markPassword(element);
          notePasswords(element);
        });
      }
    }
  };
  // Pending mutations are also consumed synchronously by save().
  const observer = typeof MutationObserver === 'function' ? new MutationObserver(absorb) : null;

  const isSecret = (el: RememberedField): boolean => {
    if (el.type === 'password') markPassword(el);
    if (everPassword.has(el) || passwordNames.has(el.name)) {
      markPassword(el);
      return true;
    }
    if (el.closest('[data-field-memory="off"]')) return true;
    const tokens = (el.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/);
    return tokens.some((token) => SECRET_AUTOCOMPLETE.has(token));
  };

  const fields = (): RememberedField[] =>
    Array.from(
      form.querySelectorAll<RememberedField>('input[name], textarea[name], select[name]'),
    ).filter((el) => !isSecret(el) && !UNREMEMBERED_TYPES.has(el.type));

  const save = (): void => {
    if (observer) absorb(observer.takeRecords());
    const values: Record<string, string | string[]> = {};
    for (const field of fields()) {
      if (isInput(field) && field.type === 'checkbox') {
        const checked = Array.isArray(values[field.name]) ? (values[field.name] as string[]) : [];
        if (field.checked) checked.push(field.value);
        values[field.name] = checked;
      } else if (isInput(field) && field.type === 'radio') {
        if (field.checked) values[field.name] = field.value;
      } else if (isSelect(field) && field.multiple) {
        values[field.name] = Array.from(field.selectedOptions, (option) => option.value);
      } else {
        values[field.name] = field.value;
      }
    }
    storage.setItem(storageKey, JSON.stringify(values));
  };

  const restore = (): void => {
    const raw = storage.getItem(storageKey);
    if (!raw) return;
    let values: Record<string, unknown>;
    try {
      values = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    if (typeof values !== 'object' || values === null) return;
    for (const field of fields()) {
      if (!Object.prototype.hasOwnProperty.call(values, field.name)) continue;
      const stored = values[field.name];
      if (isInput(field) && field.type === 'checkbox') {
        if (Array.isArray(stored)) field.checked = stored.includes(field.value);
      } else if (isInput(field) && field.type === 'radio') {
        if (typeof stored === 'string') field.checked = field.value === stored;
      } else if (isSelect(field)) {
        const wanted = Array.isArray(stored) ? stored : [stored];
        const options = Array.from(field.options);
        if (field.multiple) {
          for (const option of options) option.selected = wanted.includes(option.value);
        } else {
          const match = options.find((option) => option.value === wanted[0]);
          if (match) match.selected = true;
        }
      } else if (typeof stored === 'string' && field.value === '') {
        field.value = stored;
      }
    }
  };

  const onInput = (): void => save();
  const stop = (): void => {
    if (observer) absorb(observer.takeRecords());
    observer?.disconnect();
    form.removeEventListener('input', onInput);
    form.removeEventListener('change', onInput);
  };

  try {
    observer?.observe(form, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['type', 'name'],
      attributeOldValue: true,
    });
    notePasswords(form);
    restore();
    form.addEventListener('input', onInput);
    form.addEventListener('change', onInput);
  } catch (error) {
    stop();
    throw error;
  }

  return {
    save,
    clear: () => storage.removeItem(storageKey),
    stop,
  };
}

// ============================================================
// Accessible Authentication (WCAG 3.3.8)
// ============================================================

/**
 * Re-enables pasting into a field that blocks it. Password managers and copy
 * from a note are common ways people avoid a memory or transcription test, and
 * blocking paste undermines WCAG 3.3.8.
 *
 * It clears inline `onpaste` blockers on the field and installs a capturing
 * listener on `root` that stops the paste event before any field-level blocker
 * runs. Because it neutralises the field's own paste handlers, apply it only to
 * fields whose paste is being wrongly suppressed.
 *
 * @param field - The input, textarea, or editable element to unblock
 * @param root - Ancestor to capture on (default `document`)
 * @returns A cleanup function that removes the override
 *
 * @example
 * ```ts
 * allowPaste(document.querySelector('#one-time-code')!);
 * ```
 */
export function allowPaste(
  field: HTMLElement,
  root: Document | HTMLElement = document,
): () => void {
  field.removeAttribute('onpaste');
  field.onpaste = null;

  const allow = (event: Event): void => {
    const target = event.target as Node | null;
    if (target && field.contains(target)) {
      // Capture-phase stop: the field's own blocking listener never runs,
      // and default paste is left intact.
      event.stopImmediatePropagation();
    }
  };
  root.addEventListener('paste', allow, true);
  return () => root.removeEventListener('paste', allow, true);
}

/** A potential accessible-authentication barrier found by {@link auditAuthentication}. */
export interface AuthBarrier {
  /** The field or control the concern relates to. */
  element: HTMLElement;
  /** What the concern is. */
  issue: 'paste-blocked' | 'autocomplete-missing';
  /** A short, human-readable explanation. */
  detail: string;
}

/**
 * Inspects a form for common cognitive-function-test barriers under WCAG 3.3.8:
 * inputs that block paste, and credential fields without an `autocomplete`
 * attribute (which prevents password managers from filling them). It looks at
 * password and email inputs and at fields whose `autocomplete` marks a user
 * name, password or one-time code.
 *
 * This is a static heuristic — it flags things to review, not confirmed
 * failures. It reads the inline `onpaste` attribute and `data-block-paste`, and
 * cannot detect paste-blocking added with `addEventListener` or later at runtime.
 *
 * @param form - The form to inspect
 * @returns Any barriers found
 */
export function auditAuthentication(form: HTMLFormElement): AuthBarrier[] {
  const barriers: AuthBarrier[] = [];
  const credentialInputs = Array.from(
    form.querySelectorAll<HTMLInputElement>(
      [
        'input[type="password"]',
        'input[type="email"]',
        'input[autocomplete~="username" i]',
        'input[autocomplete~="current-password" i]',
        'input[autocomplete~="new-password" i]',
        'input[autocomplete~="one-time-code" i]',
      ].join(','),
    ),
  );

  for (const input of credentialInputs) {
    const inlinePaste = input.getAttribute('onpaste') ?? '';
    if (
      /\breturn\s+false\b|\bpreventDefault\s*\(/.test(inlinePaste) ||
      input.dataset.blockPaste === 'true'
    ) {
      barriers.push({
        element: input,
        issue: 'paste-blocked',
        detail: 'Field blocks paste, defeating password managers and manual copy.',
      });
    }
    if (!input.hasAttribute('autocomplete')) {
      barriers.push({
        element: input,
        issue: 'autocomplete-missing',
        detail: 'Credential field has no autocomplete attribute for assistive fill.',
      });
    }
  }

  return barriers;
}

// ============================================================
// Undo Controller (WCAG 3.3.4 / 3.3.6 — reversible actions)
// ============================================================

/** An undo/redo controller over snapshots of type `T`. */
export interface UndoController<T> {
  /** Record a new committed state, clearing any redo history. */
  push: (state: T) => void;
  /** Step back one state and return it, or `undefined` if none. */
  undo: () => T | undefined;
  /** Step forward one state and return it, or `undefined` if none. */
  redo: () => T | undefined;
  /** Whether a prior state is available to undo to. */
  canUndo: () => boolean;
  /** Whether a later state is available to redo to. */
  canRedo: () => boolean;
  /** The current state, or `undefined` before the first push. */
  current: () => T | undefined;
}

/**
 * A small undo/redo stack for making consequential actions reversible, which
 * lowers the stakes of a mistake for everyone and supports WCAG 3.3.4/3.3.6.
 *
 * @param initial - Optional starting state
 * @returns An {@link UndoController}
 *
 * @example
 * ```ts
 * const history = createUndoController(document.body.innerHTML);
 * history.push(nextHtml);
 * const previous = history.undo();
 * ```
 */
export function createUndoController<T>(initial?: T): UndoController<T> {
  const stack: T[] = initial === undefined ? [] : [initial];
  let index = stack.length - 1;

  return {
    push: (state: T) => {
      stack.splice(index + 1);
      stack.push(state);
      index = stack.length - 1;
    },
    undo: () => {
      if (index <= 0) return undefined;
      index -= 1;
      return stack[index];
    },
    redo: () => {
      if (index >= stack.length - 1) return undefined;
      index += 1;
      return stack[index];
    },
    canUndo: () => index > 0,
    canRedo: () => index < stack.length - 1,
    current: () => (index >= 0 ? stack[index] : undefined),
  };
}
