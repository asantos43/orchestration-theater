// SPDX-License-Identifier: MPL-2.0
import { NotificationMessageSchema } from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { ScenarioSystemMessagePayloadSchema } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import { createSilentLogger } from '../logger.js';
import { captureLogger } from '../test-helpers.js';
import { createChatNotificationChannel } from './chat-channel.js';

/** The `chat` channel: a `scenario.system_message` of kind `notification`, the way the recovery notice is written. */

const message = (extra: Record<string, unknown> = {}) =>
  NotificationMessageSchema.parse({
    kind: 'decision_needed',
    severity: 'warning',
    title: 'Pick a branch',
    body: 'Two branches fit.',
    scenarioId: 's1',
    playId: 'p1',
    ...extra,
  });

describe('the chat channel', () => {
  it('writes a system message of kind notification for the scenario, with the play on the envelope', async () => {
    const store = new InMemoryStore({ clock: new FakeClock() });
    const channel = createChatNotificationChannel({
      events: store.events,
      logger: createSilentLogger(),
    });
    expect(await channel.deliver(message())).toEqual([{ channel: 'chat', status: 'sent' }]);
    const [event] = await store.events.readFrom(0, 10);
    expect(event).toMatchObject({
      type: 'scenario.system_message',
      scenarioId: 's1',
      playId: 'p1',
    });
    expect(ScenarioSystemMessagePayloadSchema.parse(event?.payload)).toEqual({
      scenarioId: 's1',
      kind: 'notification',
      notificationKind: 'decision_needed',
      severity: 'warning',
      title: 'Pick a branch',
      body: 'Two branches fit.',
      playId: 'p1',
    });
  });

  it('has no chat for a message with no scenario: no delivery, nothing written', async () => {
    const store = new InMemoryStore({ clock: new FakeClock() });
    const channel = createChatNotificationChannel({
      events: store.events,
      logger: createSilentLogger(),
    });
    expect(await channel.deliver(message({ scenarioId: undefined, playId: undefined }))).toEqual(
      [],
    );
    expect(await store.events.readFrom(0, 10)).toHaveLength(0);
  });

  it('says failed, and logs, when the record cannot be written', async () => {
    const { logger, lines } = captureLogger();
    const channel = createChatNotificationChannel({
      events: { append: () => Promise.reject(new Error('disk full')) },
      logger,
    });
    const [delivery] = await channel.deliver(message());
    expect(delivery).toMatchObject({ channel: 'chat', status: 'failed', reason: 'failed' });
    expect(lines.some((line) => line.level === 'error')).toBe(true);
  });
});
