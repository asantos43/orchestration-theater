// SPDX-License-Identifier: MPL-2.0
import {
  AdapterUnavailable,
  BROWSER_SESSION_PORT_VERSION,
  type BrowserPageState,
  type BrowserProfileMode,
  type BrowserScope,
  type BrowserSession,
} from '@otheater/core';
import { describe, expect, it } from 'vitest';
import { ProfileRouter } from './router.js';

const PAGE: BrowserPageState = { url: 'https://example.test/', title: 'Example' };

/** A browser that records what it was asked and answers with its own name in the title. */
class RecordingSession implements BrowserSession {
  readonly implements = {
    port: 'BrowserSession',
    range: `^${BROWSER_SESSION_PORT_VERSION}`,
  } as const;
  readonly calls: string[] = [];
  stateValue: BrowserPageState | undefined;
  failClose = false;

  constructor(
    readonly id: string,
    private readonly profiles: readonly BrowserProfileMode[],
    private readonly extension = false,
  ) {}

  capabilities() {
    return { profiles: this.profiles, extension: this.extension };
  }

  private answer(call: string): Promise<BrowserPageState> {
    this.calls.push(call);
    return Promise.resolve({ ...PAGE, title: this.id });
  }

  open(_scope: BrowserScope, url: string) {
    return this.answer(`open ${url}`);
  }
  read() {
    this.calls.push('read');
    return Promise.resolve({ ...PAGE, title: this.id, text: '', tree: '', truncated: false });
  }
  screenshot(_scope: BrowserScope, ref?: string) {
    this.calls.push(`screenshot ${ref ?? ''}`.trim());
    return Promise.resolve({
      ...PAGE,
      title: this.id,
      mimeType: 'image/png' as const,
      data: new Uint8Array(),
    });
  }
  click(_scope: BrowserScope, ref: string) {
    return this.answer(`click ${ref}`);
  }
  fill(_scope: BrowserScope, ref: string, value: string) {
    return this.answer(`fill ${ref} ${value}`);
  }
  pressKey(_scope: BrowserScope, key: string) {
    return this.answer(`key ${key}`);
  }
  state() {
    this.calls.push('state');
    return Promise.resolve(this.stateValue);
  }
  closeScenario(scenarioId: string) {
    this.calls.push(`closeScenario ${scenarioId}`);
    return this.failClose ? Promise.reject(new Error('close failed')) : Promise.resolve();
  }
  close() {
    this.calls.push('close');
    return this.failClose ? Promise.reject(new Error('close failed')) : Promise.resolve();
  }
}

const scopeOf = (profile: BrowserProfileMode): BrowserScope => ({
  scenarioId: 's1',
  profile,
  guard: () => ({ allow: true }),
});

function setup(withOther = true) {
  const extension = new RecordingSession('extension', ['extension'], true);
  const other = new RecordingSession('other', ['shared', 'per_scenario']);
  const router = new ProfileRouter(extension, withOther ? other : undefined);
  return { extension, other, router };
}

describe('ProfileRouter', () => {
  it('names itself and follows the port version', () => {
    const { router } = setup();
    expect(router.id).toBe('profile-router');
    expect(router.implements).toEqual({
      port: 'BrowserSession',
      range: `^${BROWSER_SESSION_PORT_VERSION}`,
    });
  });

  it('sends every call of an extension scope to the extension and nothing to the other browser', async () => {
    const { router, extension, other } = setup();
    const scope = scopeOf('extension');
    await router.open(scope, 'https://example.test/');
    await router.read(scope, { maxChars: 10 });
    await router.screenshot(scope, 'e1');
    await router.click(scope, 'e1');
    await router.fill(scope, 'e2', 'x');
    await router.pressKey(scope, 'Enter');
    expect(extension.calls).toEqual([
      'open https://example.test/',
      'read',
      'screenshot e1',
      'click e1',
      'fill e2 x',
      'key Enter',
    ]);
    expect(other.calls).toEqual([]);
  });

  it('sends every call of another profile to the other browser', async () => {
    const { router, extension, other } = setup();
    for (const profile of ['shared', 'per_scenario'] as const) {
      const page = await router.open(scopeOf(profile), 'https://example.test/');
      expect(page.title).toBe('other');
    }
    await router.pressKey(scopeOf('shared'), 'Tab');
    expect(other.calls).toEqual([
      'open https://example.test/',
      'open https://example.test/',
      'key Tab',
    ]);
    expect(extension.calls).toEqual([]);
  });

  it('with no other browser, a call of another profile is AdapterUnavailable at once', () => {
    const { router, extension } = setup(false);
    expect(() => router.open(scopeOf('shared'), 'https://example.test/')).toThrow(
      AdapterUnavailable,
    );
    expect(() => router.click(scopeOf('shared'), 'e1')).toThrow(AdapterUnavailable);
    expect(extension.calls).toEqual([]);
  });

  it('says what both browsers can do: the profiles of the other one plus the extension', () => {
    expect(setup().router.capabilities()).toEqual({
      profiles: ['shared', 'per_scenario', 'extension'],
      extension: true,
    });
    expect(setup(false).router.capabilities()).toEqual({
      profiles: ['extension'],
      extension: true,
    });
  });

  it('does not repeat the extension profile when the other browser already lists it', () => {
    const router = new ProfileRouter(
      new RecordingSession('extension', ['extension'], true),
      new RecordingSession('other', ['shared', 'extension']),
    );
    expect(router.capabilities().profiles).toEqual(['shared', 'extension']);
  });

  it('state asks the extension first and only then the other browser', async () => {
    const { router, extension, other } = setup();
    extension.stateValue = { ...PAGE, title: 'from extension' };
    other.stateValue = { ...PAGE, title: 'from other' };
    await expect(router.state('s1')).resolves.toMatchObject({ title: 'from extension' });
    expect(other.calls).toEqual([]);
    extension.stateValue = undefined;
    await expect(router.state('s1')).resolves.toMatchObject({ title: 'from other' });
    other.stateValue = undefined;
    await expect(router.state('s1')).resolves.toBeUndefined();
    await expect(setup(false).router.state('s1')).resolves.toBeUndefined();
  });

  it('closeScenario and close go to both browsers', async () => {
    const { router, extension, other } = setup();
    await router.closeScenario('s1');
    await router.close();
    expect(extension.calls).toEqual(['closeScenario s1', 'close']);
    expect(other.calls).toEqual(['closeScenario s1', 'close']);
  });

  it('an extension that fails to close does not keep the other one open', async () => {
    const { router, extension, other } = setup();
    extension.failClose = true;
    await expect(router.closeScenario('s1')).resolves.toBeUndefined();
    await expect(router.close()).resolves.toBeUndefined();
    expect(other.calls).toEqual(['closeScenario s1', 'close']);
  });
});
