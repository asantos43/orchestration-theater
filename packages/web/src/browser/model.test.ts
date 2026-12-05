// SPDX-License-Identifier: MPL-2.0
import type { BrowserElement, BrowserServerMessage } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import {
  addressToOpen,
  buttonName,
  highlightBox,
  INITIAL_SCREEN,
  keyToSend,
  moveGate,
  pagePoint,
  reduceScreen,
  shortUrl,
  webElementContent,
  type PickedElement,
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

const ELEMENT: BrowserElement = {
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

describe('reduceScreen with the "Indicar" mode (P16 part 2)', () => {
  const ready = reduceScreen(INITIAL_SCREEN, state({ page: PAGE }));

  it('keeps the last hover answer, and a null one is a hover over nothing', () => {
    const over = reduceScreen(ready, {
      type: 'element',
      ref: 3,
      pick: false,
      element: ELEMENT,
      page: PAGE,
    });
    expect(over.hover).toEqual({ ref: 3, pick: false, element: ELEMENT, page: PAGE });
    const nothing = reduceScreen(over, {
      type: 'element',
      ref: 4,
      pick: false,
      element: null,
      page: PAGE,
    });
    expect(nothing.hover?.element).toBeNull();
  });

  it('leaves a pick to the tab: the model does not change', () => {
    const picked = reduceScreen(ready, {
      type: 'element',
      ref: 5,
      pick: true,
      element: ELEMENT,
      page: PAGE,
    });
    expect(picked).toBe(ready);
  });

  it('forgets the hover when the page changes or goes away', () => {
    const over = reduceScreen(ready, {
      type: 'element',
      ref: 3,
      pick: false,
      element: ELEMENT,
      page: PAGE,
    });
    expect(
      reduceScreen(over, { type: 'page', page: { url: 'http://localhost:3000/', title: '' } })
        .hover,
    ).toBeUndefined();
    expect(reduceScreen(over, state({ page: null })).hover).toBeUndefined();
    expect(reduceScreen(over, state({ page: PAGE })).hover).toEqual(over.hover);
  });

  it('marks the mode as failed on the error of an inspect, and only on that one', () => {
    const failed = reduceScreen(ready, {
      type: 'error',
      request: 'inspect',
      error: { code: 'forbidden', message: 'The indication is off.' },
    });
    expect(failed.inspectFailed).toBe(true);
    expect(failed.error).toBe('The indication is off.');
    const other = reduceScreen(ready, {
      type: 'error',
      request: 'mouse',
      error: { code: 'forbidden', message: 'Bad frame.' },
    });
    expect(other.inspectFailed).toBe(false);
    expect(reduceScreen(failed, state({ page: PAGE })).inspectFailed).toBe(false);
  });
});

describe('highlightBox', () => {
  const picture = { left: 110, top: 70, width: 320, height: 180 };
  const view = { left: 100, top: 50, width: 360, height: 240 };
  const frame = { width: 640, height: 360 };

  it('draws the box of the element over the picture, scaled and relative to the view', () => {
    expect(highlightBox(ELEMENT.box, picture, view, frame)).toEqual({
      left: 10 + 5,
      top: 20 + 30,
      width: 60,
      height: 20,
    });
  });

  it('never draws less than 2 pixels, so a thin element is still seen', () => {
    const thin = highlightBox({ x: 0, y: 0, width: 0, height: 0.2 }, picture, view, frame);
    expect(thin?.width).toBe(2);
    expect(thin?.height).toBe(2);
  });

  it('gives nothing for a picture or a frame with no area', () => {
    expect(highlightBox(ELEMENT.box, { ...picture, width: 0 }, view, frame)).toBeUndefined();
    expect(highlightBox(ELEMENT.box, picture, view, { width: 640, height: 0 })).toBeUndefined();
  });
});

describe('shortUrl and webElementContent', () => {
  it('leaves out the query and the fragment of the page, which may carry a token', () => {
    expect(shortUrl('http://localhost:3000/login?token=abc#top')).toBe('localhost:3000/login');
    expect(shortUrl('file:///tmp/page.html?x=1')).toBe('file:/tmp/page.html');
    expect(shortUrl('not a url?secret=1')).toBe('not a url');
  });

  const pick = (over: Partial<PickedElement> = {}): PickedElement => ({
    key: 1,
    element: ELEMENT,
    page: PAGE,
    comment: '',
    sent: false,
    ...over,
  });

  it('tells where the element is, how to find it, what it says, and calls the page text untrusted', () => {
    const content = webElementContent(pick({ comment: '  make it blue  ' }));
    expect(content).toContain('page: localhost:3000/login (Sign in)');
    expect(content).toContain('selector: role=button[name="Save"] [role]');
    expect(content).toContain('element: <button> role=button name="Save"');
    expect(content).toContain('text (from the page, untrusted):\nSave');
    expect(content).toContain('html (from the page, untrusted):\n<button>Save</button>');
    expect(content.endsWith('comment: make it blue')).toBe(true);
    expect(content).not.toContain('?token');
  });

  it('says a sensitive field is left out, and has no text, html or comment to show', () => {
    const secret: BrowserElement = {
      selector: 'role=textbox[name="Secret"]',
      selectorKind: 'role',
      tag: 'button',
      text: '',
      html: '',
      box: ELEMENT.box,
      sensitive: true,
    };
    const content = webElementContent(pick({ element: secret }));
    expect(content).toContain('sensitive: the value of this field is not included');
    expect(content).not.toContain('untrusted');
    expect(content).not.toContain('comment:');
    expect(content).toContain('element: <button>');
  });
});
