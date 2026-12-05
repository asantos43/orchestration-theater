// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { NotFound } from '../errors.js';
import {
  isBrowserInspect,
  isBrowserScreen,
  type BrowserElementInfo,
} from '../ports/browser-screen.js';
import { FakeBrowserSession } from './fake-browser-session.js';

const OPTIONS = { maxTextChars: 300, maxHtmlChars: 1200 };

function element(selector: string, box: BrowserElementInfo['box']): BrowserElementInfo {
  return { selector, selectorKind: 'css', tag: 'div', text: '', html: '', box, sensitive: false };
}

async function withPage(session: FakeBrowserSession, scenarioId = 's1'): Promise<void> {
  session.addPage('http://localhost:4173/app', { title: 'App', text: 'x', tree: '' });
  await session.open(
    { scenarioId, profile: 'shared', guard: () => Promise.resolve({ allow: true }) },
    'http://localhost:4173/app',
  );
}

describe('FakeBrowserSession.elementAt (BrowserInspect)', () => {
  it('is found by the guards of the optional halves, and a plain object is not', () => {
    const session = new FakeBrowserSession();
    expect(isBrowserInspect(session)).toBe(true);
    expect(isBrowserScreen(session)).toBe(true);
    expect(isBrowserInspect({})).toBe(false);
  });

  it('answers with the smallest box that has the point, and undefined outside every box', async () => {
    const session = new FakeBrowserSession();
    await withPage(session);
    session.setElements('s1', [
      element('body', { x: 0, y: 0, width: 640, height: 360 }),
      element('button', { x: 10, y: 10, width: 80, height: 30 }),
    ]);
    const scope = { scenarioId: 's1' };
    expect((await session.elementAt(scope, { x: 20, y: 20 }, OPTIONS))?.selector).toBe('button');
    expect((await session.elementAt(scope, { x: 300, y: 200 }, OPTIONS))?.selector).toBe('body');
    expect(await session.elementAt(scope, { x: 900, y: 900 }, OPTIONS)).toBeUndefined();
    expect(session.inspected.map((entry) => [entry.x, entry.y])).toEqual([
      [20, 20],
      [300, 200],
      [900, 900],
    ]);
    expect(session.inspected[0]?.options).toEqual(OPTIONS);
  });

  it('is NotFound with no page, and the elements go with the scenario', async () => {
    const session = new FakeBrowserSession();
    await expect(
      session.elementAt({ scenarioId: 's1' }, { x: 1, y: 1 }, OPTIONS),
    ).rejects.toBeInstanceOf(NotFound);
    await withPage(session);
    session.setElements('s1', [element('body', { x: 0, y: 0, width: 10, height: 10 })]);
    await session.closeScenario('s1');
    await withPage(session);
    expect(await session.elementAt({ scenarioId: 's1' }, { x: 1, y: 1 }, OPTIONS)).toBeUndefined();
  });
});
