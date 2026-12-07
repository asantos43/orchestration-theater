// SPDX-License-Identifier: MPL-2.0
import type { ClientEvent } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import type { DaemonApi } from './daemon-api.js';
import { actionSlug, comboField, DesktopEvents, EVENT_QUEUE_LIMIT } from './events.js';

function event(n: number): ClientEvent {
  return { type: 'desktop.gpu_fallback', data: { reason: n % 2 === 0 ? 'crash' : 'init_failed' } };
}

function recorder(): { api: DaemonApi; sent: ClientEvent[]; fail: { error: Error | undefined } } {
  const sent: ClientEvent[] = [];
  const fail: { error: Error | undefined } = { error: undefined };
  const api: DaemonApi = {
    getConfig: () => Promise.resolve({}),
    watchQuitRequests: () => () => undefined,
    sendEvent: (e) => {
      if (fail.error !== undefined) return Promise.reject(fail.error);
      sent.push(e);
      return Promise.resolve();
    },
  };
  return { api, sent, fail };
}

describe('DesktopEvents', () => {
  it('holds events until there is a session, then sends them in order', async () => {
    const logs: string[] = [];
    const events = new DesktopEvents((_level, message) => logs.push(message));
    const { api, sent } = recorder();
    events.emit(event(0));
    events.emit(event(1));
    expect(events.pending).toBe(2);
    events.attach(api);
    await events.flush();
    expect(sent).toEqual([event(0), event(1)]);
    expect(events.pending).toBe(0);
  });

  it('sends at once when there is a session', async () => {
    const events = new DesktopEvents(() => undefined);
    const { api, sent } = recorder();
    events.attach(api);
    events.emit(event(0));
    await events.flush();
    expect(sent).toEqual([event(0)]);
  });

  it.each([0, 1, 2, 3, 4, 5, 6])(
    'sends an event emitted %i microtasks after the first, however close to the end of the drain',
    async (ticks) => {
      const events = new DesktopEvents(() => undefined);
      const { api, sent } = recorder();
      events.attach(api);
      events.emit(event(0));
      for (let tick = 0; tick < ticks; tick += 1) await Promise.resolve();
      events.emit(event(1));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(sent).toEqual([event(0), event(1)]);
      expect(events.pending).toBe(0);
    },
  );

  it('keeps an event the daemon did not take and tries it again at the next flush', async () => {
    const logs: string[] = [];
    const events = new DesktopEvents((level, message) => logs.push(`${level}:${message}`));
    const { api, sent, fail } = recorder();
    events.attach(api);
    fail.error = new Error('down');
    events.emit(event(0));
    await events.flush();
    expect(sent).toEqual([]);
    expect(events.pending).toBe(1);
    expect(logs).toContain('warn:cannot send desktop.gpu_fallback: down');
    fail.error = undefined;
    await events.flush();
    expect(sent).toEqual([event(0)]);
  });

  it('drops the oldest event and tells so when the queue is full', () => {
    const logs: string[] = [];
    const events = new DesktopEvents((_level, message) => logs.push(message));
    for (let n = 0; n < EVENT_QUEUE_LIMIT + 3; n += 1) events.emit(event(n));
    expect(events.pending).toBe(EVENT_QUEUE_LIMIT);
    expect(logs.filter((line) => line.startsWith('event queue full'))).toHaveLength(3);
  });

  it('flushing with no session resolves at once', async () => {
    const events = new DesktopEvents(() => undefined);
    events.emit(event(0));
    await expect(events.flush()).resolves.toBeUndefined();
    expect(events.pending).toBe(1);
  });
});

describe('actionSlug', () => {
  it('turns the camel case ids of the registry into the slug of the protocol', () => {
    expect(actionSlug('layout.toggleSidebar')).toBe('layout.toggle_sidebar');
    expect(actionSlug('app.quickChat')).toBe('app.quick_chat');
    expect(actionSlug('chat.send')).toBe('chat.send');
  });

  it('keeps the result inside the pattern', () => {
    expect(actionSlug('9lives')).toBe('a9lives');
    expect(actionSlug('A B')).toBe('a_b');
    expect(actionSlug('x'.repeat(100))).toHaveLength(48);
    expect(actionSlug('layout.toggleSidebar')).toMatch(/^[a-z][a-z0-9_.-]*$/);
  });
});

describe('comboField', () => {
  it('keeps a combination as it is', () => {
    expect(comboField('Ctrl+Alt+K')).toBe('Ctrl+Alt+K');
    expect(comboField('Ctrl+,')).toBe('Ctrl+,');
  });

  it('removes what the protocol does not take and has a fallback', () => {
    expect(comboField('Ctrl + K')).toBe('Ctrl+K');
    expect(comboField('   ')).toBe('unknown');
    expect(comboField('K'.repeat(50))).toHaveLength(32);
  });
});
