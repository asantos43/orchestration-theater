// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment -- the answers of the API are read as loose JSON */
import { join } from 'node:path';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import type { DaemonId } from '@otheater/protocol';
import { vi } from 'vitest';
import { createSilentLogger } from '../../logger.js';
import { RecoveryGate } from '../../recovery/gate.js';
import { ScheduleManager } from '../../scheduler/manage.js';
import { ScheduleRepository } from '../../scheduler/schedule-repository.js';
import type { SchedulerService } from '../../scheduler/service.js';
import type { WorkflowLibrary } from '../../workflows/library.js';
import { makeTempDataDir, RecordingSituations } from '../../test-helpers.js';
import { ApiServer } from '../server.js';
import { commandRegistrar } from './command.js';
import type { CommandRouteDeps, ReadRouteDeps } from './deps.js';
import { IdempotencyCache } from './idempotency.js';
import { registerScheduleCommands, registerScheduleRoutes } from './schedules.js';

/**
 * The routes of the schedules (Phase 9b, P10) over the real HTTP server, with a store in memory,
 * the real {@link ScheduleManager} and a scheduler that only counts the calls.
 */

const DAEMON_ID = '3f2b8a52-6a9a-4a0e-9c7e-7d3e0f6a1b12' as DaemonId;
const START = Date.parse('2026-05-10T12:00:00Z');
const TOKEN = 'b'.repeat(43);

const cleanups: (() => Promise<void>)[] = [];

/** Stops every rig made since the last call. */
export async function closeRigs(): Promise<void> {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
}

export interface Rig {
  readonly server: ApiServer;
  readonly token: string;
  readonly store: InMemoryStore;
  readonly wake: ReturnType<typeof vi.fn>;
  readonly fire: ReturnType<typeof vi.fn>;
  call(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }>;
}

export interface RigOptions {
  /** A daemon that composes no scheduler (the routes answer 503). */
  readonly bare?: boolean;
  /**
   * Parts the rig takes from the caller (the acceptance tests of Phase 9b put the real scheduler
   * and the clock of the engine behind the routes). Without them: a clock of its own, a store in
   * memory, a scheduler that only counts the calls and a library that knows `nightly`.
   */
  readonly clock?: FakeClock;
  readonly store?: InMemoryStore;
  readonly scheduler?: Pick<SchedulerService, 'wake' | 'fire'>;
  readonly library?: Pick<WorkflowLibrary, 'resolve'>;
}

export async function makeRig(options: RigOptions = {}): Promise<Rig> {
  const tmp = await makeTempDataDir();
  const clock = options.clock ?? new FakeClock(START);
  const store = options.store ?? new InMemoryStore({ clock });
  const wake = vi.fn();
  const fire = vi.fn((id?: string) => Promise.resolve(id === 'SCH404' ? undefined : 1));
  const schedules =
    options.bare === true
      ? undefined
      : new ScheduleManager({
          clock,
          repository: new ScheduleRepository({ store, clock }),
          scheduler: options.scheduler ?? { wake, fire },
          library: options.library ?? {
            resolve: (id: string) =>
              Promise.resolve(id === 'nightly' ? ({ id } as never) : undefined),
          },
          events: store.events,
          logger: createSilentLogger(),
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
    maxBodyBytes: 256 * 1024,
    rejectionWindowMs: 10_000,
    now: () => 1_000_000,
    logger: createSilentLogger(),
    situations: new RecordingSituations(),
    gate,
  });
  cleanups.push(async () => {
    await server.stop();
    await tmp.dispose();
  });
  registerScheduleRoutes(server.handlers, { store, schedules } as unknown as ReadRouteDeps);
  const register = commandRegistrar(
    server.handlers,
    new IdempotencyCache({ clock, ttlMs: () => 60_000 }),
    createSilentLogger(),
  );
  registerScheduleCommands(register, { store, schedules } as unknown as CommandRouteDeps);
  return {
    server,
    token: TOKEN,
    store,
    wake,
    fire,
    async call(method, path, body) {
      const response = await fetch(`${server.url}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${TOKEN}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, json: await response.json() };
    },
  };
}
