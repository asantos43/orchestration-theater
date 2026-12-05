// SPDX-License-Identifier: MPL-2.0
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolRefusal } from '../../tools/context.js';
import { ExtensionStopped } from './errors.js';
import { FakeLink, browserConfig, connect, hello, makeHub } from './fakes.test-support.js';
import { makeProfileResolver } from './profile.js';

function setup() {
  const made = makeHub();
  const resolve = makeProfileResolver({
    hub: made.hub,
    situations: made.situations,
    clock: { now: () => Date.now() },
  });
  return { ...made, resolve };
}

/** Settles the promise's rejection into a value, so a test reads it after the clock moved. */
function outcome<T>(promise: Promise<T>): Promise<{ value: T } | { error: unknown }> {
  return promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('makeProfileResolver: profiles that are not the extension', () => {
  it('leaves shared and per_scenario as they are, with no event', async () => {
    const { resolve, situations } = setup();
    await expect(resolve(browserConfig({ profile: 'shared' }), 's1')).resolves.toBe('shared');
    await expect(resolve(browserConfig({ profile: 'per_scenario' }), 's1')).resolves.toBe(
      'per_scenario',
    );
    expect(situations.recorded).toEqual([]);
  });

  it('keeps refusing import (the rule of P16)', async () => {
    const { resolve } = setup();
    await expect(resolve(browserConfig({ profile: 'import' }), 's1')).rejects.toMatchObject({
      code: 'profile_unavailable',
    });
  });
});

describe('makeProfileResolver: with an extension', () => {
  it('uses the extension when one is connected and not stopped, in every fallback mode', async () => {
    const { resolve, hub, situations } = setup();
    connect(hub);
    for (const fallback of ['shared', 'fail', 'wait'] as const) {
      await expect(resolve(browserConfig({ profile: 'extension', fallback }), 's1')).resolves.toBe(
        'extension',
      );
    }
    expect(situations.of('browser.extension.fallback')).toEqual([]);
  });

  it('refuses with ExtensionStopped when every extension is stopped, and never falls to another profile', async () => {
    const { resolve, hub, situations } = setup();
    connect(hub, new FakeLink('dev-1'), true);
    for (const fallback of ['shared', 'fail', 'wait'] as const) {
      await expect(
        resolve(browserConfig({ profile: 'extension', fallback }), 's1'),
      ).rejects.toBeInstanceOf(ExtensionStopped);
    }
    expect(situations.of('browser.extension.fallback')).toEqual([]);
  });

  it('uses a usable extension even when another one is stopped', async () => {
    const { resolve, hub } = setup();
    connect(hub, new FakeLink('dev-a'), true);
    connect(hub, new FakeLink('dev-b'));
    await expect(resolve(browserConfig({ profile: 'extension' }), 's1')).resolves.toBe('extension');
  });
});

describe('makeProfileResolver: fallback shared', () => {
  it('runs in the shared profile and tells it once, not once per call', async () => {
    const { resolve, situations } = setup();
    const config = browserConfig({ profile: 'extension', fallback: 'shared' });
    await expect(resolve(config, 's1')).resolves.toBe('shared');
    await expect(resolve(config, 's1')).resolves.toBe('shared');
    expect(situations.of('browser.extension.fallback')).toEqual([
      { scenarioId: 's1', mode: 'shared', outcome: 'shared', waitedMs: 0 },
    ]);
    expect(situations.recorded[0]?.correlation).toEqual({ scenarioId: 's1' });
    // Another scenario is told apart.
    await resolve(config, 's2');
    expect(situations.of('browser.extension.fallback')).toHaveLength(2);
  });

  it('tells again when the extension came and went in between', async () => {
    const { resolve, hub, situations } = setup();
    const config = browserConfig({ profile: 'extension', fallback: 'shared' });
    await resolve(config, 's1');
    const link = connect(hub);
    await expect(resolve(config, 's1')).resolves.toBe('extension');
    hub.detach(link, 'client_closed');
    await expect(resolve(config, 's1')).resolves.toBe('shared');
    expect(situations.of('browser.extension.fallback')).toHaveLength(2);
  });
});

describe('makeProfileResolver: fallback fail', () => {
  it('refuses at once with profile_unavailable, and tells it once', async () => {
    const { resolve, situations } = setup();
    const config = browserConfig({ profile: 'extension', fallback: 'fail' });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const error = await resolve(config, 's1').then(
        () => undefined,
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(ToolRefusal);
      expect(error).toMatchObject({ code: 'profile_unavailable' });
      expect((error as Error).message).toContain('browser.fallback is "fail"');
    }
    expect(situations.of('browser.extension.fallback')).toEqual([
      { scenarioId: 's1', mode: 'fail', outcome: 'refused', waitedMs: 0 },
    ]);
  });
});

describe('makeProfileResolver: fallback wait', () => {
  const wait = (ms: number, extra: { mode?: 'on' | 'off' } = {}) =>
    browserConfig({
      profile: 'extension',
      fallback: 'wait',
      extension: { wait_timeout: ms, ...extra },
    });

  it('waits for an extension that connects, and runs in it', async () => {
    const { resolve, hub, situations } = setup();
    const result = outcome(resolve(wait(60_000), 's1'));
    await vi.advanceTimersByTimeAsync(2000);
    const link = new FakeLink();
    hub.attach(link);
    hub.receive(link, hello());
    await expect(result).resolves.toEqual({ value: 'extension' });
    expect(situations.of('browser.extension.fallback')).toEqual([
      { scenarioId: 's1', mode: 'wait', outcome: 'waited', waitedMs: 2000 },
    ]);
    expect(situations.of('browser.extension.wait_timeout')).toEqual([]);
  });

  it('really waits up to wait_timeout, then refuses with profile_unavailable and a wait_timeout event', async () => {
    const { resolve, situations } = setup();
    const result = outcome(resolve(wait(5000), 's1'));
    await vi.advanceTimersByTimeAsync(4999);
    expect(situations.of('browser.extension.wait_timeout')).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    const settled = await result;
    expect(settled).toMatchObject({ error: { code: 'profile_unavailable' } });
    expect((settled as { error: Error }).error.message).toContain('5000 ms');
    expect(situations.of('browser.extension.wait_timeout')).toEqual([
      { scenarioId: 's1', waitedMs: 5000 },
    ]);
    expect(situations.recorded.at(-1)?.correlation).toEqual({ scenarioId: 's1' });
  });

  it('with wait_timeout 0 it does not wait at all', async () => {
    const { resolve, situations } = setup();
    const settled = await outcome(resolve(wait(0), 's1'));
    expect(settled).toMatchObject({ error: { code: 'profile_unavailable' } });
    expect((settled as { error: Error }).error.message).toContain('wait_timeout is 0');
    expect(situations.of('browser.extension.wait_timeout')).toEqual([
      { scenarioId: 's1', waitedMs: 0 },
    ]);
  });

  it('with the extension mode off it does not wait either, whatever wait_timeout says', async () => {
    const { resolve } = setup();
    const settled = await outcome(resolve(wait(60_000, { mode: 'off' }), 's1'));
    expect(settled).toMatchObject({ error: { code: 'profile_unavailable' } });
  });

  it('stops waiting when the call is aborted', async () => {
    const { resolve } = setup();
    const controller = new AbortController();
    const result = outcome(resolve(wait(60_000), 's1', controller.signal));
    await vi.advanceTimersByTimeAsync(1000);
    controller.abort();
    await expect(result).resolves.toMatchObject({ error: { code: 'profile_unavailable' } });
  });

  it('an extension that connects stopped is ExtensionStopped, not a fallback', async () => {
    const { resolve, hub } = setup();
    const result = outcome(resolve(wait(60_000), 's1'));
    const link = new FakeLink();
    hub.attach(link);
    hub.receive(link, hello(true));
    const settled = await result;
    expect(settled).toMatchObject({ error: expect.any(ExtensionStopped) as unknown });
  });
});
