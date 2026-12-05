// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- the answers of the API are read as loose JSON */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { FakeClock, FakeDictation } from '@otheater/core/testing';
import type { DaemonId } from '@otheater/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { BrowserDictation } from '../../dictation/browser.js';
import { DictationService } from '../../dictation/service.js';
import { createSilentLogger } from '../../logger.js';
import { RecoveryGate } from '../../recovery/gate.js';
import { makeTempDataDir, RecordingSituations } from '../../test-helpers.js';
import { ApiServer } from '../server.js';
import { commandRegistrar } from './command.js';
import type { CommandRouteDeps } from './deps.js';
import { registerDictationCommands } from './dictation.js';
import { IdempotencyCache } from './idempotency.js';

/**
 * The routes of the dictation (Phase 12, P14): over the real HTTP server (ephemeral port) and the
 * real `DictationService`, with the fake engine. No whisper.cpp, network or microphone.
 */

const DAEMON_ID = '3f2b8a52-6a9a-4a0e-9c7e-7d3e0f6a1b11' as DaemonId;
const TOKEN = 'c'.repeat(43);

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function makeRig(options: { withService?: boolean } = {}) {
  const tmp = await makeTempDataDir();
  const clock = new FakeClock();
  const situations = new RecordingSituations();
  const local = new FakeDictation({ script: ['hello world'] });
  const dictation =
    options.withService === false
      ? undefined
      : new DictationService({
          local,
          browser: new BrowserDictation(),
          settings: () => ({
            engine: 'auto',
            fallback: 'warn',
            language: 'auto',
            maxDurationMs: 120_000,
            partialIntervalMs: 2_000,
          }),
          clock,
          situations,
        });
  const gate = new RecoveryGate();
  gate.open();
  const server = await ApiServer.start({
    port: 'auto',
    token: TOKEN,
    tokenMode: 'persistent',
    tokenFile: join(tmp.dir, 'api-token'),
    discoveryFile: join(tmp.dir, 'api.json'),
    daemonId: DAEMON_ID,
    maxBodyBytes: 1024 * 1024,
    rejectionWindowMs: 10_000,
    now: () => 1_000_000,
    logger: createSilentLogger(),
    situations,
    gate,
  });
  cleanups.push(async () => {
    await server.stop();
    await tmp.dispose();
  });
  registerDictationCommands(
    commandRegistrar(
      server.handlers,
      new IdempotencyCache({ clock, ttlMs: () => 60_000 }),
      createSilentLogger(),
    ),
    { dictation } as unknown as CommandRouteDeps,
  );
  return {
    local,
    situations,
    async post(path: string, body: unknown): Promise<{ status: number; json: any }> {
      const response = await fetch(`${server.url}${path}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${TOKEN}`,
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify(body),
      });
      return { status: response.status, json: await response.json() };
    },
  };
}

const pcm = Buffer.from(new Uint8Array(64_000)).toString('base64');

describe('the dictation routes (P14)', () => {
  it('runs a local dictation from start to finish', async () => {
    const rig = await makeRig();
    const started = await rig.post('/v1/dictation-sessions', { language: 'en' });
    expect(started.status).toBe(200);
    expect(started.json).toMatchObject({ engine: 'local', audioLeavesMachine: false });
    const id: string = started.json.id;

    const sent = await rig.post(`/v1/dictation-sessions/${id}/audio`, { pcm, seq: 0 });
    expect(sent).toMatchObject({ status: 200, json: { audioMs: 2000 } });

    const text = await rig.post(`/v1/dictation-sessions/${id}/transcribe`, { final: true });
    expect(text.status).toBe(200);
    expect(text.json).toMatchObject({ text: 'hello world', final: true, audioMs: 2000 });

    const done = await rig.post(`/v1/dictation-sessions/${id}/finish`, {
      outcome: 'inserted',
      chars: 11,
    });
    expect(done).toMatchObject({ status: 200, json: { ok: true } });
    expect(rig.situations.of('dictation.started')).toHaveLength(1);
    expect(rig.situations.of('dictation.stopped')).toHaveLength(1);
    expect(JSON.stringify(rig.situations.recorded)).not.toContain('hello world');
  });

  it('answers the codes of the API for a gap, an unknown dictation and a failed engine', async () => {
    const rig = await makeRig();
    const started = await rig.post('/v1/dictation-sessions', {});
    const id: string = started.json.id;
    const gap = await rig.post(`/v1/dictation-sessions/${id}/audio`, { pcm, seq: 3 });
    expect(gap.status).toBe(409);
    expect(gap.json.error.code).toBe('conflict');
    const unknown = await rig.post('/v1/dictation-sessions/nope/finish', { outcome: 'sent' });
    expect(unknown.status).toBe(404);
    await rig.post(`/v1/dictation-sessions/${id}/audio`, { pcm, seq: 0 });
    rig.local.failNext();
    const failed = await rig.post(`/v1/dictation-sessions/${id}/transcribe`, { final: true });
    expect(failed.status).toBe(503);
    expect(failed.json.error.code).toBe('unavailable');
  });

  it('refuses a body with an unknown field', async () => {
    const rig = await makeRig();
    const bad = await rig.post('/v1/dictation-sessions', { engine: 'local' });
    expect(bad.status).toBe(400);
    expect(bad.json.error.code).toBe('invalid_input');
  });

  it('answers 503 when the daemon has no dictation', async () => {
    const rig = await makeRig({ withService: false });
    const started = await rig.post('/v1/dictation-sessions', {});
    expect(started.status).toBe(503);
    expect(started.json.error.code).toBe('unavailable');
  });
});
