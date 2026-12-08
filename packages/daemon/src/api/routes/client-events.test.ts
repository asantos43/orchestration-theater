// SPDX-License-Identifier: MPL-2.0
import { readFile } from 'node:fs/promises';
import { FakeClock, InMemorySecretVault, InMemoryStore } from '@otheater/core/testing';
import { DESKTOP_EVENT_TYPES } from '@otheater/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../../config.js';
import { startDaemon, type DaemonHandle } from '../../daemon.js';
import { createSilentLogger } from '../../logger.js';
import { dataPaths } from '../../paths.js';
import { makeTempDataDir, NO_CLIENTS } from '../../test-helpers.js';
import { frameData, SseReader } from '../sse-reader-fixture.js';

/**
 * `POST /v1/client-events` (Phase 13, P2; docs/33): the desktop app tells the daemon what happened
 * to the shell. Against the daemon as it starts, with the fake clock, the in-memory store and
 * vault and no client (nothing real runs).
 */

let tmp: Awaited<ReturnType<typeof makeTempDataDir>>;
let daemon: DaemonHandle | undefined;
let readers: SseReader[];

async function start(): Promise<DaemonHandle> {
  const clock = new FakeClock();
  daemon = await startDaemon({
    dataDir: tmp.dir,
    clientSearch: NO_CLIENTS,
    config: parseConfig('backup:\n  when: manual\n'),
    overrides: { clock, vault: new InMemorySecretVault(), store: new InMemoryStore({ clock }) },
    logger: createSilentLogger(),
    version: '0.0.0-test',
  });
  return daemon;
}

async function client(handle: DaemonHandle) {
  const token = (await readFile(dataPaths(tmp.dir).apiToken, 'utf8')).trim();
  const post = async (body: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(`${handle.api.url}/v1/client-events`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, text, json: JSON.parse(text) as unknown };
  };
  return { token, post };
}

/** Gives the queue of the situations time to write what it was given (to prove nothing was). */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 200));
}

/** The events are written by the queue of the situations: waits until `read` returns `count`. */
async function waitForEvents(handle: DaemonHandle, type: string, count: number) {
  const deadline = Date.now() + 5000;
  for (;;) {
    const events = (await handle.store.events.readFrom(0, 10_000)).filter(
      (event) => event.type === type,
    );
    if (events.length >= count || Date.now() > deadline) return events;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

beforeEach(async () => {
  tmp = await makeTempDataDir();
  readers = [];
});

afterEach(async () => {
  for (const reader of readers) await reader.close();
  await daemon?.stop();
  daemon = undefined;
  await tmp.dispose();
});

/** One valid `data` for each name the app may write. */
const VALID: Readonly<Record<(typeof DESKTOP_EVENT_TYPES)[number], unknown>> = {
  'desktop.started': { version: '1.2.3', platform: 'linux', framework: 'electron' },
  'desktop.quit': { reason: 'user', uptimeMs: 1500 },
  'desktop.closed_to_tray': {},
  'desktop.no_service': { action: 'assistant', reason: 'no_daemon' },
  'desktop.shortcut_unavailable': { kind: 'global', action: 'quick_chat', combo: 'Ctrl+Alt+Space' },
  'desktop.quick_chat.sent': { mode: 'last_scenario', target: 'scenario', scenarioId: 'S1' },
  'desktop.quick_chat.rejected': { reason: 'sender', channel: 'sent' },
  'desktop.deep_link.opened': { route: 'scenario' },
  'desktop.deep_link.rejected': { reason: 'scheme' },
  'desktop.gpu_fallback': { reason: 'init_failed' },
  'desktop.tray_unavailable': {},
  'desktop.navigation_blocked': { kind: 'file' },
  'desktop.config_unreadable': {},
  'desktop.event_stream_failed': { reason: 'unreachable' },
  'desktop.presence_unavailable': { reason: 'write_failed' },
  'desktop.about.rejected': { reason: 'sender', channel: 'close' },
  'desktop.about.load_failed': { kind: 'splash' },
  'desktop.about.state_failed': { reason: 'write' },
};

describe('POST /v1/client-events', () => {
  it('writes each desktop.* event to the log with its data as the payload', async () => {
    const handle = await start();
    const { post } = await client(handle);
    for (const type of DESKTOP_EVENT_TYPES) {
      const answer = await post({ type, data: VALID[type] });
      expect(answer.status, answer.text).toBe(200);
      expect(answer.json).toEqual({ recorded: true });
      const [event] = await waitForEvents(handle, type, 1);
      expect(event?.payload).toEqual(VALID[type]);
      // The event is global: it has no scenario.
      expect(event?.scenarioId).toBeUndefined();
    }
  });

  it('shows the event on the SSE stream', async () => {
    const handle = await start();
    const { token, post } = await client(handle);
    const response = await fetch(`${handle.api.url}/v1/events`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.ok).toBe(true);
    const reader = new SseReader(response.body ?? new ReadableStream());
    readers.push(reader);
    expect((await post({ type: 'desktop.gpu_fallback', data: { reason: 'crash' } })).status).toBe(
      200,
    );
    const [frame] = await reader.events(1);
    if (frame === undefined) throw new Error('no frame on the stream');
    const envelope = frameData(frame);
    expect(envelope.type).toBe('desktop.gpu_fallback');
    expect(envelope.payload).toEqual({ reason: 'crash' });
  });

  it('refuses any other type, even a real event of the daemon, and writes nothing', async () => {
    const handle = await start();
    const { post } = await client(handle);
    for (const body of [
      { type: 'daemon.notice', data: { kind: 'client_warning', subject: 'x', detail: null } },
      { type: 'layout.changed', data: {} },
      { type: 'desktop.unknown', data: {} },
      { type: 'quick_chat.sent', data: { target: 'ask' } },
      { data: {} },
      {},
    ]) {
      const refused = await post(body);
      expect(refused.status, JSON.stringify(body)).toBe(400);
    }
    const all = await handle.store.events.readFrom(0, 10_000);
    expect(all.filter((event) => event.type.startsWith('desktop.'))).toEqual([]);
    expect(all.filter((event) => event.type === 'layout.changed')).toEqual([]);
  });

  it('refuses data outside the schema of its type: extra fields, the text of the quick chat, bad values', async () => {
    const handle = await start();
    const { post } = await client(handle);
    for (const body of [
      {
        type: 'desktop.quick_chat.sent',
        data: { mode: 'ask', target: 'new_chat', text: 'hello there' },
      },
      { type: 'desktop.quick_chat.sent', data: { mode: 'ask', target: 'elsewhere' } },
      { type: 'desktop.quick_chat.sent', data: { target: 'new_chat' } },
      { type: 'desktop.quick_chat.sent', data: {} },
      { type: 'desktop.started', data: { ...(VALID['desktop.started'] as object), extra: 1 } },
      {
        type: 'desktop.started',
        data: { version: 'has space', platform: 'linux', framework: 'tauri' },
      },
      { type: 'desktop.started', data: { version: '1.0', platform: 'amiga', framework: 'tauri' } },
      { type: 'desktop.quit', data: { reason: 'user', uptimeMs: -1 } },
      { type: 'desktop.closed_to_tray', data: { anything: true } },
      { type: 'desktop.deep_link.rejected', data: { reason: 'otheater://scenario/S1' } },
      {
        type: 'desktop.shortcut_unavailable',
        data: { kind: 'global', action: 'Quick Chat', combo: 'x' },
      },
      { type: 'desktop.started', data: VALID['desktop.started'], extra: true },
    ]) {
      const refused = await post(body);
      expect(refused.status, JSON.stringify(body)).toBe(400);
    }
    await settle();
    expect(await waitForEvents(handle, 'desktop.quick_chat.sent', 0)).toHaveLength(0);
  });

  it('wants the token, like the other routes', async () => {
    const handle = await start();
    const response = await fetch(`${handle.api.url}/v1/client-events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'desktop.closed_to_tray', data: {} }),
    });
    expect(response.status).toBe(401);
    const wrong = await fetch(`${handle.api.url}/v1/client-events`, {
      method: 'POST',
      headers: { authorization: 'Bearer nope', 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'desktop.closed_to_tray', data: {} }),
    });
    expect(wrong.status).toBe(401);
    await settle();
    expect(await waitForEvents(handle, 'desktop.closed_to_tray', 0)).toHaveLength(0);
  });
});
