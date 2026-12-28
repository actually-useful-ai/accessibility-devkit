// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createDwellActivation,
  findUndersizedTargets,
  getTargetSize,
  makeKeyboardDraggable,
  makePointerCancellable,
  meetsTargetSize,
  preventRapidRepeat,
  type DragMove,
} from './index';

/** jsdom does not lay out elements, so fix a size for measurement tests. */
function sizeOf(el: HTMLElement, width: number, height: number): void {
  el.getBoundingClientRect = () =>
    ({ width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0 }) as DOMRect;
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('target size', () => {
  it('measures an element and applies the AA and AAA thresholds', () => {
    const button = document.createElement('button');
    sizeOf(button, 24, 30);

    expect(getTargetSize(button)).toEqual({ width: 24, height: 30 });
    expect(meetsTargetSize(button, 'AA')).toBe(true);
    expect(meetsTargetSize(button, 'AAA')).toBe(false);
  });

  it('collects only the undersized interactive targets, ignoring zero-size ones', () => {
    document.body.innerHTML = `
      <button id="small">a</button>
      <button id="big">b</button>
      <button id="hidden">c</button>
      <span id="static">not interactive</span>
    `;
    sizeOf(document.querySelector('#small')!, 20, 20);
    sizeOf(document.querySelector('#big')!, 40, 40);
    sizeOf(document.querySelector('#hidden')!, 0, 0);

    const undersized = findUndersizedTargets(document.body, 'AA');

    expect(undersized.map((el) => el.id)).toEqual(['small']);
  });

  it('checks summaries and the less common widget roles', () => {
    document.body.innerHTML = `
      <details><summary id="summary">More</summary></details>
      <div id="slider" role="slider"></div>
      <div id="option" role="option"></div>
      <div id="check" role="menuitemcheckbox"></div>
      <div id="radio" role="menuitemradio"></div>
      <div id="tree" role="treeitem"></div>
    `;
    const ids = ['summary', 'slider', 'option', 'check', 'radio', 'tree'];
    for (const id of ids) sizeOf(document.querySelector(`#${id}`)!, 10, 10);

    expect(findUndersizedTargets(document.body).map((el) => el.id)).toEqual(ids);
  });
});

describe('pointer cancellation', () => {
  it('fires on a completed press but not when the pointer leaves first', () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    const onActivate = vi.fn();
    makePointerCancellable(el, onActivate);

    el.dispatchEvent(new Event('pointerdown'));
    el.dispatchEvent(new Event('pointerup'));
    expect(onActivate).toHaveBeenCalledTimes(1);

    el.dispatchEvent(new Event('pointerdown'));
    el.dispatchEvent(new Event('pointerleave'));
    el.dispatchEvent(new Event('pointerup'));
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('stops firing after cleanup', () => {
    const el = document.createElement('button');
    const onActivate = vi.fn();
    const stop = makePointerCancellable(el, onActivate);
    stop();

    el.dispatchEvent(new Event('pointerdown'));
    el.dispatchEvent(new Event('pointerup'));
    el.click();
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('runs the action for a click that has no pointer press, as Enter and Space send', () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    const onActivate = vi.fn();
    makePointerCancellable(el, onActivate);

    el.dispatchEvent(new MouseEvent('click', { detail: 0 }));
    expect(onActivate).toHaveBeenCalledTimes(1);

    // A press that was cancelled by sliding off must not swallow the next key press.
    el.dispatchEvent(new Event('pointerdown'));
    el.dispatchEvent(new Event('pointerleave'));
    el.dispatchEvent(new MouseEvent('click', { detail: 0 }));
    expect(onActivate).toHaveBeenCalledTimes(2);
  });

  it('counts a press and the click it produces once', () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    const onActivate = vi.fn();
    makePointerCancellable(el, onActivate);

    el.dispatchEvent(new Event('pointerdown'));
    el.dispatchEvent(new Event('pointerup'));
    el.dispatchEvent(new MouseEvent('click', { detail: 1 }));
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('ignores a press that starts with a secondary button', () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    const onActivate = vi.fn();
    makePointerCancellable(el, onActivate);

    el.dispatchEvent(new MouseEvent('pointerdown', { button: 2 }));
    el.dispatchEvent(new MouseEvent('pointerup', { button: 2 }));
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('gives up the pointer capture that touch takes, so sliding off can cancel', () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    el.hasPointerCapture = () => true;
    el.releasePointerCapture = vi.fn();
    makePointerCancellable(el, vi.fn());

    const down = new Event('pointerdown');
    Object.defineProperty(down, 'pointerId', { value: 7 });
    el.dispatchEvent(down);

    expect(el.releasePointerCapture).toHaveBeenCalledWith(7);
  });
});

describe('keyboard drag alternative', () => {
  it('emits single-step moves for arrow keys and makes the handle focusable', () => {
    const handle = document.createElement('div');
    document.body.appendChild(handle);
    const moves: DragMove[] = [];
    makeKeyboardDraggable(handle, { onMove: (m) => moves.push(m) });

    expect(handle.getAttribute('tabindex')).toBe('0');

    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));

    expect(moves).toEqual([
      { dx: 1, dy: 0 },
      { dx: 0, dy: -1 },
    ]);
  });

  it('commits on Enter and restores the original tabindex on cleanup', () => {
    const handle = document.createElement('div');
    const onCommit = vi.fn();
    const stop = makeKeyboardDraggable(handle, { onMove: vi.fn(), onCommit });

    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(onCommit).toHaveBeenCalledTimes(1);

    stop();
    expect(handle.hasAttribute('tabindex')).toBe(false);
  });
});

describe('tremor tolerance', () => {
  it('rejects a missing interval or delay instead of guessing one', () => {
    const el = document.createElement('button');
    // @ts-expect-error the interval is required
    expect(() => preventRapidRepeat(vi.fn())).toThrow(RangeError);
    // @ts-expect-error the delay is required
    expect(() => createDwellActivation(el, { onActivate: vi.fn() })).toThrow(RangeError);
  });

  it('drops repeat calls inside the interval and allows them after it', () => {
    vi.useFakeTimers();
    const handler = vi.fn();
    const guarded = preventRapidRepeat(handler, 500);

    guarded();
    guarded();
    expect(handler).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(500);
    guarded();
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('activates on dwell and cancels when the pointer leaves early', () => {
    vi.useFakeTimers();
    const el = document.createElement('button');
    const onActivate = vi.fn();
    createDwellActivation(el, { delayMs: 800, onActivate });

    el.dispatchEvent(new Event('pointerenter'));
    vi.advanceTimersByTime(400);
    el.dispatchEvent(new Event('pointerleave'));
    vi.advanceTimersByTime(800);
    expect(onActivate).not.toHaveBeenCalled();

    el.dispatchEvent(new Event('pointerenter'));
    vi.advanceTimersByTime(800);
    expect(onActivate).toHaveBeenCalledTimes(1);
  });
});

describe('review fixes', () => {
  it('leaves arrow keys alone when they come from a field inside the handle', () => {
    document.body.innerHTML = '<div id="handle"><input id="field"></div>';
    const handle = document.getElementById('handle')!;
    const onMove = vi.fn();
    const stop = makeKeyboardDraggable(handle, { onMove });

    const fromField = new KeyboardEvent('keydown', {
      key: 'ArrowLeft',
      bubbles: true,
      cancelable: true,
    });
    document.getElementById('field')!.dispatchEvent(fromField);
    expect(onMove).not.toHaveBeenCalled();
    expect(fromField.defaultPrevented).toBe(false);

    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(onMove).toHaveBeenCalledTimes(1);
    stop();
  });

  it('refuses a dwell delay longer than a timer can hold', () => {
    const element = document.createElement('button');
    expect(() =>
      createDwellActivation(element, { delayMs: 2_147_483_648, onActivate: vi.fn() }),
    ).toThrow(RangeError);
  });
});

describe('keyboard drag modifier regression', () => {
  it.each(['altKey', 'ctrlKey', 'metaKey'])('leaves arrows with %s untouched', (modifier) => {
    const handle = document.createElement('div');
    document.body.appendChild(handle);
    const onMove = vi.fn();
    const stop = makeKeyboardDraggable(handle, { onMove });
    try {
      for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
        const event = new KeyboardEvent('keydown', { key, cancelable: true, [modifier]: true });
        handle.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
      }
      expect(onMove).not.toHaveBeenCalled();
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true }));
      expect(onMove).toHaveBeenCalledWith({ dx: 1, dy: 0 });
    } finally {
      stop();
    }
  });
});
