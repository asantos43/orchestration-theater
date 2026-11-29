// SPDX-License-Identifier: MPL-2.0
import {
  NOTIFIER_PORT_VERSION,
  type NotificationChannel,
  type NotificationChannelName,
  type NotificationDelivery,
  type ParsedNotificationMessage,
} from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { NotificationFailedPayloadSchema, NotificationSentPayloadSchema } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import type { NotificationOsMode } from '../config.js';
import { createSilentLogger } from '../logger.js';
import { captureLogger } from '../test-helpers.js';
import { createNotifier, type NotificationSettings } from './notifier.js';

/**
 * The dispatcher: which channels it uses, that a channel that fails (or throws, or hangs) never
 * brings down the others or the caller, and the events it writes for each delivery.
 */

type Behavior = (
  message: ParsedNotificationMessage,
  signal?: AbortSignal,
) => Promise<readonly NotificationDelivery[]>;

interface FakeChannel extends NotificationChannel {
  readonly seen: ParsedNotificationMessage[];
}

function fakeChannel(
  channel: NotificationChannelName,
  behavior: Behavior = () => Promise.resolve([{ channel, status: 'sent' }]),
): FakeChannel {
  const seen: ParsedNotificationMessage[] = [];
  return {
    id: `fake-${channel}`,
    implements: { port: 'Notifier', range: `^${NOTIFIER_PORT_VERSION}` },
    channel,
    seen,
    deliver(message, signal) {
      seen.push(message);
      return behavior(message, signal);
    },
  };
}

function setup(
  channels: readonly NotificationChannel[],
  settings: Partial<{
    channels: readonly NotificationChannelName[];
    os: NotificationOsMode;
    timeoutMs: number;
  }> = {},
  logger = createSilentLogger(),
) {
  const store = new InMemoryStore({ clock: new FakeClock() });
  const clock = new FakeClock();
  let current: NotificationSettings = {
    channels: ['chat', 'os', 'plugin'],
    os: 'when_graphical',
    timeoutMs: 10_000,
    ...settings,
  };
  const notifier = createNotifier({
    settings: () => current,
    channels,
    events: store.events,
    logger,
    clock,
  });
  return {
    notifier,
    clock,
    store,
    change: (next: Partial<NotificationSettings>) => {
      current = { ...current, ...next };
    },
    written: async () =>
      (await store.events.readFrom(0, 1000)).filter((event) =>
        event.type.startsWith('notification.'),
      ),
  };
}

/** Lets the channels that answer at once be heard before the clock moves. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const note = {
  kind: 'finished',
  title: 'The nightly run finished',
  body: 'All done.',
  scenarioId: 's1',
  playId: 'p1',
} as const;

describe('the Notifier: the channels', () => {
  it('sends to the three channels by default, in order, and reports each delivery', async () => {
    const chat = fakeChannel('chat');
    const os = fakeChannel('os');
    const plugin = fakeChannel('plugin', () =>
      Promise.resolve([{ channel: 'plugin', plugin: 'mail', status: 'sent' }]),
    );
    const { notifier } = setup([chat, os, plugin]);
    const report = await notifier.notify(note);
    expect(report.deliveries).toEqual([
      { channel: 'chat', status: 'sent' },
      { channel: 'os', status: 'sent' },
      { channel: 'plugin', plugin: 'mail', status: 'sent' },
    ]);
    expect(chat.seen[0]).toMatchObject({ kind: 'finished', severity: 'info', title: note.title });
  });

  it('uses only the channels of notification.channels', async () => {
    const chat = fakeChannel('chat');
    const os = fakeChannel('os');
    const plugin = fakeChannel('plugin');
    const { notifier } = setup([chat, os, plugin], { channels: ['chat'] });
    const report = await notifier.notify(note);
    expect(report.deliveries.map((delivery) => delivery.channel)).toEqual(['chat']);
    expect(os.seen).toHaveLength(0);
    expect(plugin.seen).toHaveLength(0);
  });

  it('takes the os channel out with notification.os: off, whatever channels says', async () => {
    const os = fakeChannel('os');
    const chat = fakeChannel('chat');
    const { notifier } = setup([chat, os], { os: 'off' });
    await notifier.notify(note);
    expect(os.seen).toHaveLength(0);
    expect(chat.seen).toHaveLength(1);
  });

  it('reads the settings on each notification, so a change of the configuration is seen', async () => {
    const chat = fakeChannel('chat');
    const os = fakeChannel('os');
    const { notifier, change } = setup([chat, os], { channels: ['chat'] });
    await notifier.notify(note);
    expect(os.seen).toHaveLength(0);
    change({ channels: ['chat', 'os'] });
    await notifier.notify(note);
    expect(os.seen).toHaveLength(1);
  });

  it('has no delivery at all when every channel is off or has nobody to deliver to', async () => {
    const none = setup([fakeChannel('chat')], { channels: [] });
    expect((await none.notifier.notify(note)).deliveries).toEqual([]);
    const nobody = setup([fakeChannel('plugin', () => Promise.resolve([]))]);
    expect((await nobody.notifier.notify(note)).deliveries).toEqual([]);
    expect(await nobody.written()).toHaveLength(0);
  });
});

describe('the Notifier: a failing channel', () => {
  it('never brings down the others: a failed, a thrown error and a rejection each become a delivery', async () => {
    const { logger, lines } = captureLogger();
    const broken = fakeChannel('chat', () =>
      Promise.resolve([{ channel: 'chat', status: 'failed', reason: 'failed', detail: 'no disk' }]),
    );
    const throws = fakeChannel('os', () => {
      throw new Error('boom');
    });
    const rejects = fakeChannel('plugin', () => Promise.reject(new Error('later')));
    const { notifier } = setup([broken, throws, rejects], {}, logger);
    const report = await notifier.notify(note);
    expect(report.deliveries).toEqual([
      { channel: 'chat', status: 'failed', reason: 'failed', detail: 'no disk' },
      expect.objectContaining({ channel: 'os', status: 'failed', reason: 'failed' }),
      expect.objectContaining({ channel: 'plugin', status: 'failed', reason: 'failed' }),
    ]);
    expect(lines.filter((line) => line.msg.includes('a channel threw')).length).toBe(2);
  });

  it('delivers through the good channels while one is broken', async () => {
    const broken = fakeChannel('os', () => Promise.reject(new Error('boom')));
    const chat = fakeChannel('chat');
    const { notifier } = setup([broken, chat]);
    const report = await notifier.notify(note);
    expect(report.deliveries).toEqual([
      expect.objectContaining({ channel: 'os', status: 'failed' }),
      { channel: 'chat', status: 'sent' },
    ]);
    expect(chat.seen).toHaveLength(1);
  });

  it('gives a channel that does not answer in time a timeout, aborts it, and goes on with the others', async () => {
    let aborted = false;
    const slow = fakeChannel(
      'os',
      (_message, signal) =>
        new Promise<readonly NotificationDelivery[]>(() => {
          signal?.addEventListener('abort', () => {
            aborted = true;
          });
        }),
    );
    const chat = fakeChannel('chat');
    const { notifier, clock } = setup([chat, slow], { timeoutMs: 5000 });
    const pending = notifier.notify(note);
    await settle();
    await clock.advance(5000);
    const report = await pending;
    expect(report.deliveries).toEqual([
      { channel: 'chat', status: 'sent' },
      expect.objectContaining({ channel: 'os', status: 'failed', reason: 'timeout' }),
    ]);
    expect(aborted).toBe(true);
    expect(clock.pendingSleeps).toBe(0);
  });

  it('does not leave a timer behind when every channel answers', async () => {
    const { notifier, clock } = setup([fakeChannel('chat'), fakeChannel('os')]);
    await notifier.notify(note);
    expect(clock.pendingSleeps).toBe(0);
  });

  it('never rejects, even when the settings cannot be read', async () => {
    const { logger, lines } = captureLogger();
    const notifier = createNotifier({
      settings: () => {
        throw new Error('no config');
      },
      channels: [fakeChannel('chat')],
      events: new InMemoryStore({ clock: new FakeClock() }).events,
      logger,
      clock: new FakeClock(),
    });
    const report = await notifier.notify(note);
    expect(report.deliveries).toEqual([expect.objectContaining({ status: 'failed' })]);
    expect(lines.some((line) => line.level === 'error')).toBe(true);
  });

  it('never rejects when the event cannot be written', async () => {
    const { logger, lines } = captureLogger();
    const notifier = createNotifier({
      settings: () => ({ channels: ['chat'], os: 'when_graphical', timeoutMs: 1000 }),
      channels: [fakeChannel('chat')],
      events: { append: () => Promise.reject(new Error('disk full')) },
      logger,
      clock: new FakeClock(),
    });
    const report = await notifier.notify(note);
    expect(report.deliveries).toEqual([{ channel: 'chat', status: 'sent' }]);
    expect(lines.some((line) => line.msg.includes('event of a delivery was not written'))).toBe(
      true,
    );
  });
});

describe('the Notifier: the events', () => {
  it('writes notification.sent for a delivery, with the scenario and the play on the envelope', async () => {
    const { notifier, written } = setup([fakeChannel('chat')]);
    await notifier.notify(note);
    const [event] = await written();
    expect(event).toMatchObject({
      type: 'notification.sent',
      scenarioId: 's1',
      playId: 'p1',
    });
    expect(NotificationSentPayloadSchema.parse(event?.payload)).toEqual({
      channel: 'chat',
      kind: 'finished',
      severity: 'info',
      title: 'The nightly run finished',
      scenarioId: 's1',
      playId: 'p1',
    });
  });

  it('writes notification.failed with the reason, and no_session is one of them, with no error', async () => {
    const skipped = fakeChannel('os', () =>
      Promise.resolve([
        { channel: 'os', status: 'failed', reason: 'no_session', detail: 'no graphical session' },
      ]),
    );
    const { notifier, written } = setup([skipped]);
    const report = await notifier.notify({ ...note, severity: 'error', kind: 'failed' });
    expect(report.deliveries).toHaveLength(1);
    const [event] = await written();
    expect(event?.type).toBe('notification.failed');
    expect(NotificationFailedPayloadSchema.parse(event?.payload)).toMatchObject({
      channel: 'os',
      reason: 'no_session',
      detail: 'no graphical session',
      kind: 'failed',
      severity: 'error',
    });
  });

  it('writes one event for each plugin of the plugin channel, with its id', async () => {
    const plugin = fakeChannel('plugin', () =>
      Promise.resolve([
        { channel: 'plugin', plugin: 'mail', status: 'sent' },
        { channel: 'plugin', plugin: 'hook', status: 'failed', reason: 'timeout' },
      ]),
    );
    const { notifier, written } = setup([plugin]);
    await notifier.notify(note);
    const events = await written();
    expect(events.map((event) => [event.type, event.payload.plugin])).toEqual([
      ['notification.sent', 'mail'],
      ['notification.failed', 'hook'],
    ]);
  });

  it('writes an event for a timeout and for a thrown error too', async () => {
    const { notifier, written, clock } = setup(
      [
        fakeChannel('chat', () => Promise.reject(new Error('boom'))),
        fakeChannel('os', () => new Promise(() => undefined)),
      ],
      { timeoutMs: 100 },
    );
    const pending = notifier.notify(note);
    await settle();
    await clock.advance(100);
    await pending;
    const reasons = (await written()).map((event) => event.payload.reason);
    expect(reasons).toEqual(['failed', 'timeout']);
  });

  it('leaves the scenario out of the envelope when the message has none', async () => {
    const { notifier, written } = setup([fakeChannel('os')]);
    await notifier.notify({ kind: 'info', title: 'Hello' });
    const [event] = await written();
    expect(event?.scenarioId).toBeUndefined();
    expect(NotificationSentPayloadSchema.parse(event?.payload)).toEqual({
      channel: 'os',
      kind: 'info',
      severity: 'info',
      title: 'Hello',
    });
  });
});

describe('the Notifier: a message that is not valid', () => {
  it('is delivered nowhere: one invalid_message delivery and its event, and the channels are not called', async () => {
    const chat = fakeChannel('chat');
    const { notifier, written } = setup([chat]);
    const report = await notifier.notify({ kind: 'party', title: '' } as never);
    expect(report.deliveries).toEqual([
      expect.objectContaining({ channel: 'chat', status: 'failed', reason: 'invalid_message' }),
    ]);
    expect(chat.seen).toHaveLength(0);
    const [event] = await written();
    expect(event?.type).toBe('notification.failed');
    expect(NotificationFailedPayloadSchema.parse(event?.payload)).toMatchObject({
      reason: 'invalid_message',
      kind: 'info',
      severity: 'error',
      title: '(invalid notification)',
    });
  });

  it('keeps the title and the kind that were good in the event', async () => {
    const { notifier, written } = setup([fakeChannel('chat')]);
    await notifier.notify({ kind: 'failed', title: 'Kept', body: 5 } as never);
    const [event] = await written();
    expect(event?.payload).toMatchObject({ kind: 'failed', title: 'Kept' });
  });
});

describe('the Notifier: the port', () => {
  it('declares the port and the version it implements', () => {
    const { notifier } = setup([]);
    expect(notifier.implements).toEqual({ port: 'Notifier', range: `^${NOTIFIER_PORT_VERSION}` });
  });
});
