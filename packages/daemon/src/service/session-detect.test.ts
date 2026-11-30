// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { FakeCommandRunner } from './service-fixture.js';
import type { Logger } from '../logger.js';
import type { SituationSink } from '../situations.js';
import {
  detectLoginSession,
  noteMissingSession,
  type SessionProbeResult,
} from './session-detect.js';

// Every probe here reads a fake environment and a fake runner: nothing asks the real system.

describe('detectLoginSession', () => {
  it('Linux: XDG_SESSION_ID means a session and asks nothing', async () => {
    const run = new FakeCommandRunner();
    const result = await detectLoginSession({
      platform: 'linux',
      env: { XDG_SESSION_ID: '3' },
      run: run.run,
      uid: 1000,
    });
    expect(result).toMatchObject({ state: 'session', platform: 'linux' });
    expect(run.calls).toEqual([]);
  });

  it('Linux: no XDG_SESSION_ID and an empty Sessions= means none', async () => {
    const run = new FakeCommandRunner().on('loginctl', { stdout: 'Sessions=\n' });
    const result = await detectLoginSession({
      platform: 'linux',
      env: {},
      run: run.run,
      uid: 1000,
    });
    expect(result).toMatchObject({ state: 'none', platform: 'linux' });
    expect(run.lines).toEqual(['loginctl show-user 1000 --property=Sessions']);
  });

  it('Linux: loginctl lists a session although the environment has none (systemd --user)', async () => {
    const run = new FakeCommandRunner().on('loginctl', { stdout: 'Sessions=2 c1\n' });
    const result = await detectLoginSession({
      platform: 'linux',
      env: {},
      run: run.run,
      uid: 1000,
    });
    expect(result.state).toBe('session');
  });

  it('Linux: a user with no session makes loginctl fail, which is none', async () => {
    const run = new FakeCommandRunner().on('loginctl', {
      code: 1,
      stderr: 'Failed to get user: User ID 1000 is not logged in or lingering',
    });
    const result = await detectLoginSession({
      platform: 'linux',
      env: {},
      run: run.run,
      uid: 1000,
    });
    expect(result.state).toBe('none');
  });

  it('Linux: no loginctl, or no user id, is unknown (no notice)', async () => {
    const missing = new FakeCommandRunner().on('loginctl', { code: -1, spawnFailed: true });
    expect(
      (await detectLoginSession({ platform: 'linux', env: {}, run: missing.run, uid: 1000 })).state,
    ).toBe('unknown');
    const noUid = new FakeCommandRunner();
    expect((await detectLoginSession({ platform: 'linux', env: {}, run: noUid.run })).state).toBe(
      'unknown',
    );
    expect(noUid.calls).toEqual([]);
  });

  it('Windows: SESSIONNAME decides', async () => {
    const run = new FakeCommandRunner();
    expect(
      await detectLoginSession({
        platform: 'win32',
        env: { SESSIONNAME: 'Console' },
        run: run.run,
      }),
    ).toMatchObject({ state: 'session', platform: 'windows' });
    expect(await detectLoginSession({ platform: 'win32', env: {}, run: run.run })).toMatchObject({
      state: 'none',
      platform: 'windows',
      signal: 'SESSIONNAME is absent',
    });
    expect(
      (await detectLoginSession({ platform: 'win32', env: { SESSIONNAME: ' ' }, run: run.run }))
        .state,
    ).toBe('none');
    expect(run.calls).toEqual([]);
  });

  it('macOS: launchctl managername System means none, Aqua a session', async () => {
    const system = new FakeCommandRunner().on('managername', { stdout: 'System\n' });
    expect(
      await detectLoginSession({ platform: 'darwin', env: {}, run: system.run, uid: 501 }),
    ).toMatchObject({ state: 'none', platform: 'macos' });
    expect(system.lines).toEqual(['launchctl managername']);

    const aqua = new FakeCommandRunner().on('managername', { stdout: 'Aqua\n' });
    expect((await detectLoginSession({ platform: 'darwin', env: {}, run: aqua.run })).state).toBe(
      'session',
    );

    const broken = new FakeCommandRunner().on('managername', { code: 1 });
    expect((await detectLoginSession({ platform: 'darwin', env: {}, run: broken.run })).state).toBe(
      'unknown',
    );
  });

  it('another system has no signal, and a runner that throws is unknown, never a rejection', async () => {
    const run = new FakeCommandRunner();
    expect(await detectLoginSession({ platform: 'freebsd', env: {}, run: run.run })).toMatchObject({
      state: 'unknown',
      platform: undefined,
    });
    const throwing = (): Promise<never> => Promise.reject(new Error('boom'));
    const result = await detectLoginSession({ platform: 'darwin', env: {}, run: throwing });
    expect(result).toMatchObject({ state: 'unknown', platform: 'macos' });
    expect(result.signal).toContain('boom');
  });
});

describe('noteMissingSession', () => {
  const logger = { warn: () => undefined } as unknown as Logger;
  const sinkOf = (): { sink: SituationSink; recorded: { type: string; payload: unknown }[] } => {
    const recorded: { type: string; payload: unknown }[] = [];
    return {
      recorded,
      sink: { record: (type, payload) => void recorded.push({ type, payload }) },
    };
  };
  const probeOf = (result: SessionProbeResult) => (): Promise<SessionProbeResult> =>
    Promise.resolve(result);

  it('records daemon.notice no_session when nobody is logged on', async () => {
    const { sink, recorded } = sinkOf();
    await noteMissingSession(
      probeOf({ state: 'none', platform: 'linux', signal: 'no XDG_SESSION_ID' }),
      logger,
      sink,
    );
    expect(recorded).toEqual([
      {
        type: 'daemon.notice',
        payload: { kind: 'no_session', subject: 'linux', detail: 'no XDG_SESSION_ID' },
      },
    ]);
  });

  it('writes nothing for a session, for unknown, with no probe, or when the probe throws', async () => {
    const { sink, recorded } = sinkOf();
    await noteMissingSession(
      probeOf({ state: 'session', platform: 'linux', signal: 'x' }),
      logger,
      sink,
    );
    await noteMissingSession(
      probeOf({ state: 'unknown', platform: 'linux', signal: 'x' }),
      logger,
      sink,
    );
    await noteMissingSession(undefined, logger, sink);
    await noteMissingSession(() => Promise.reject(new Error('boom')), logger, sink);
    expect(recorded).toEqual([]);
  });
});
