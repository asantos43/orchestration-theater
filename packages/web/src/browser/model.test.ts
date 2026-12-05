// SPDX-License-Identifier: MPL-2.0
import type { BrowserServerMessage } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import {
  addressToOpen,
  buttonName,
  INITIAL_SCREEN,
  keyToSend,
  moveGate,
  pagePoint,
  reduceScreen,
  type ScreenModel,
} from './model.js';

const PAGE = { url: 'http://localhost:3000/login', title: 'Sign in' };

function state(over: Partial<Extract<BrowserServerMessage, { type: 'state' }>> = {}) {
  return {
    type: 'state',
    scenarioId: 'S1',
    mode: 'control',
    control: 'agent',
    page: PAGE,
    available: true,
    ...over,
  } as const satisfies BrowserServerMessage;
}

function frame(seq: number): BrowserServerMessage {
  return { type: 'frame', seq, width: 1280, height: 720, mimeType: 'image/jpeg', data: 'AAAA' };
}

describe('reduceScreen', () => {
  it('starts with nothing: no mode, no page, no frame, the agent in control', () => {
    expect(INITIAL_SCREEN).toMatchObject({
      mode: undefined,
      control: 'agent',
      page: null,
      frame: undefined,
      started: false,
    });
  });

  it('takes the mode, the holder and the page from `state`', () => {
    const next = reduceScreen(INITIAL_SCREEN, state({ mode: 'view', control: 'producer' }));
    expect(next).toMatchObject({ mode: 'view', control: 'producer', page: PAGE, available: true });
  });

  it('turns a frame into a data URL of the picture and keeps its size', () => {
    const next = reduceScreen(INITIAL_SCREEN, frame(3));
    expect(next.frame).toEqual({
      seq: 3,
      width: 1280,
      height: 720,
      src: 'data:image/jpeg;base64,AAAA',
    });
  });

  it('keeps the last picture when the page changes, and drops it when the page goes away', () => {
    let model: ScreenModel = reduceScreen(INITIAL_SCREEN, frame(1));
    model = reduceScreen(model, { type: 'page', page: { ...PAGE, title: 'Other' } });
    expect(model.frame?.seq).toBe(1);
    expect(model.page?.title).toBe('Other');
    model = reduceScreen(model, { type: 'page', page: null });
    expect(model.frame).toBeUndefined();
    expect(model.page).toBeNull();
  });

  it('drops the picture of a `state` with no page too', () => {
    const model = reduceScreen(reduceScreen(INITIAL_SCREEN, frame(1)), state({ page: null }));
    expect(model.frame).toBeUndefined();
  });

  it('follows started and stopped', () => {
    const started = reduceScreen(INITIAL_SCREEN, {
      type: 'started',
      quality: 60,
      everyNthFrame: 2,
      maxWidth: 1280,
      maxHeight: 720,
    });
    expect(started.started).toBe(true);
    expect(reduceScreen(started, { type: 'stopped', reason: 'viewers_left' }).started).toBe(false);
  });

  it('follows the holder of `control`', () => {
    const next = reduceScreen(INITIAL_SCREEN, {
      type: 'control',
      holder: 'producer',
      reason: 'taken',
    });
    expect(next.control).toBe('producer');
  });

  it('keeps the message of an error until the next news', () => {
    const failed = reduceScreen(INITIAL_SCREEN, {
      type: 'error',
      error: { code: 'forbidden', message: 'not holding the page' },
      request: 'mouse',
    });
    expect(failed.error).toBe('not holding the page');
    expect(
      reduceScreen(failed, { type: 'control', holder: 'agent', reason: 'released' }).error,
    ).toBeUndefined();
  });
});

describe('pagePoint', () => {
  const box = { left: 100, top: 50, width: 640, height: 360 };
  const size = { width: 1280, height: 720 };

  it('scales the pointer from the drawn picture to the pixels of the frame', () => {
    expect(pagePoint({ clientX: 420, clientY: 230 }, box, size)).toEqual({ x: 640, y: 360 });
    expect(pagePoint({ clientX: 100, clientY: 50 }, box, size)).toEqual({ x: 0, y: 0 });
  });

  it('rounds to whole pixels and stays inside the frame', () => {
    expect(pagePoint({ clientX: 101, clientY: 51 }, box, size)).toEqual({ x: 2, y: 2 });
    expect(pagePoint({ clientX: 5000, clientY: -20 }, box, size)).toEqual({ x: 1280, y: 0 });
  });

  it('gives nothing for a picture with no area', () => {
    expect(pagePoint({ clientX: 1, clientY: 1 }, { ...box, width: 0 }, size)).toBeUndefined();
    expect(pagePoint({ clientX: 1, clientY: 1 }, { ...box, height: 0 }, size)).toBeUndefined();
  });
});

describe('the small rules of the tab', () => {
  it('names the mouse buttons', () => {
    expect([0, 1, 2, 7].map(buttonName)).toEqual(['left', 'middle', 'right', 'left']);
  });

  it('sends the key as the browser names it, and not the ones that are no key', () => {
    expect(keyToSend('Enter')).toBe('Enter');
    expect(keyToSend('a')).toBe('a');
    expect(keyToSend('ArrowLeft')).toBe('ArrowLeft');
    for (const key of ['', 'Process', 'Dead', 'Unidentified', 'x'.repeat(33)]) {
      expect(keyToSend(key), key).toBeUndefined();
    }
  });

  it('takes a typed address with no scheme as https, and leaves one with a scheme alone', () => {
    expect(addressToOpen('  example.test/a ')).toBe('https://example.test/a');
    expect(addressToOpen('http://localhost:3000')).toBe('http://localhost:3000');
    expect(addressToOpen('file:///tmp/x.html')).toBe('file:///tmp/x.html');
    expect(addressToOpen('   ')).toBeUndefined();
  });

  it('lets one `mouse move` in `minGapMs` through', () => {
    const gate = moveGate(40);
    expect([gate(1000), gate(1010), gate(1039), gate(1040), gate(1100)]).toEqual([
      true,
      false,
      false,
      true,
      true,
    ]);
  });
});
