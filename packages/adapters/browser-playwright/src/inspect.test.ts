// SPDX-License-Identifier: MPL-2.0
import type { Page } from 'playwright-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INSPECT_TIMEOUT_MS, inspectAt, shapeOf } from './inspect.js';

const GOOD = {
  selector: 'role=button[name="Save"]',
  selectorKind: 'role',
  tag: 'button',
  role: 'button',
  name: 'Save',
  text: 'Save',
  html: '<button>Save</button>',
  box: { x: 10, y: 60, width: 120, height: 40 },
  sensitive: false,
};

const OPTIONS = { maxTextChars: 300, maxHtmlChars: 1200 };

/** A page that only knows `evaluate`, which is all the inspection uses. */
function pageAnswering(evaluate: (...args: unknown[]) => Promise<unknown>): Page {
  return { evaluate } as unknown as Page;
}

describe('shapeOf (the answer of the page is untrusted data)', () => {
  it('keeps an element with the right shape', () => {
    expect(shapeOf(GOOD)).toEqual(GOOD);
  });

  it('drops the fields it does not know, and makes an odd selector kind a css one', () => {
    const shaped = shapeOf({ ...GOOD, selectorKind: 'xpath', value: 'hunter2-secret' });
    expect(shaped?.selectorKind).toBe('css');
    expect(JSON.stringify(shaped)).not.toContain('hunter2-secret');
  });

  it('leaves out a role and a name that are not strings', () => {
    const shaped = shapeOf({ ...GOOD, role: 7, name: { a: 1 } });
    expect(shaped).toBeDefined();
    expect(shaped).not.toHaveProperty('role');
    expect(shaped).not.toHaveProperty('name');
  });

  it('is undefined for null and for anything that is not an element', () => {
    for (const answer of [
      null,
      undefined,
      'button',
      42,
      {},
      { ...GOOD, selector: 1 },
      { ...GOOD, tag: undefined },
      { ...GOOD, text: null },
      { ...GOOD, html: 3 },
      { ...GOOD, sensitive: 'no' },
      { ...GOOD, box: null },
      { ...GOOD, box: 'wide' },
    ]) {
      expect(shapeOf(answer)).toBeUndefined();
    }
  });
});

describe('inspectAt', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('passes the point and the limits to the page and shapes the answer', async () => {
    const calls: unknown[][] = [];
    const page = pageAnswering((...args) => {
      calls.push(args);
      return Promise.resolve(GOOD);
    });
    await expect(inspectAt(page, { x: 20, y: 70 }, OPTIONS)).resolves.toEqual(GOOD);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[1]).toEqual({
      point: { x: 20, y: 70 },
      limits: { maxText: 300, maxHtml: 1200 },
    });
  });

  it('is undefined when nothing is at the point', async () => {
    const page = pageAnswering(() => Promise.resolve(null));
    await expect(inspectAt(page, { x: 1, y: 1 }, OPTIONS)).resolves.toBeUndefined();
  });

  it('fails when the page does not answer in time, and a late rejection is not left unhandled', async () => {
    let rejectLate: (reason: unknown) => void = () => undefined;
    const page = pageAnswering(
      () =>
        new Promise((_resolve, reject) => {
          rejectLate = reject;
        }),
    );
    const asking = inspectAt(page, { x: 1, y: 1 }, OPTIONS);
    const outcome = expect(asking).rejects.toThrow('did not answer');
    await vi.advanceTimersByTimeAsync(INSPECT_TIMEOUT_MS + 1);
    await outcome;
    // The page answers after the deadline: it must not become an unhandled rejection.
    rejectLate(new Error('too late'));
    await vi.advanceTimersByTimeAsync(10);
  });

  it('passes on the failure of the page', async () => {
    const page = pageAnswering(() => Promise.reject(new Error('Execution context was destroyed')));
    await expect(inspectAt(page, { x: 1, y: 1 }, OPTIONS)).rejects.toThrow('destroyed');
  });
});
