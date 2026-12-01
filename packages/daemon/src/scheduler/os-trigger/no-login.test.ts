// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  osTriggerNoLogin,
  windowsUserId,
  type OsTriggerNoLogin,
  type OsTriggerNoLoginInput,
} from './no-login.js';

// The policy is a table: every system against every mode of the service (Phase 10b, P4; D11).

type Service = OsTriggerNoLoginInput['service'];
const SERVICE: Service = {
  autostart: 'boot',
  linux_scope: 'user_linger',
  macos_scope: 'launch_daemon',
  windows_logon: 's4u',
};
const decide = (
  platform: NodeJS.Platform,
  service: Partial<Service>,
  userId: string | null = 'HOST\\user',
): OsTriggerNoLogin | undefined =>
  osTriggerNoLogin({ platform, service: { ...SERVICE, ...service }, userId: userId ?? undefined });

describe('the trigger of the system without a login, per system and mode', () => {
  it('a service that is not `boot` never changes the trigger, on any system', () => {
    for (const autostart of ['logon', 'manual'] as const) {
      for (const platform of ['linux', 'darwin', 'win32'] as const) {
        expect(decide(platform, { autostart, linux_scope: 'system' })).toBeUndefined();
      }
    }
  });

  it('Linux user_linger: the timer of the user manager rings with no session, so nothing changes', () => {
    expect(decide('linux', { linux_scope: 'user_linger' })).toBeUndefined();
  });

  it('Linux system: off, with the key that decided it', () => {
    expect(decide('linux', { linux_scope: 'system' })).toMatchObject({
      kind: 'off',
      subject: 'service.linux_scope',
    });
  });

  it('macOS launch_daemon: off (D11); launch_agent keeps the trigger of the user', () => {
    expect(decide('darwin', { macos_scope: 'launch_daemon' })).toMatchObject({
      kind: 'off',
      subject: 'service.macos_scope',
    });
    expect(decide('darwin', { macos_scope: 'launch_agent' })).toBeUndefined();
  });

  it('Windows s4u: the tasks log the user on by themselves', () => {
    expect(decide('win32', { windows_logon: 's4u' })).toEqual({
      kind: 'logon',
      logon: { type: 's4u', userId: 'HOST\\user' },
    });
  });

  it('Windows password: off (the daemon has no password to give the Task Scheduler)', () => {
    expect(decide('win32', { windows_logon: 'password' })).toMatchObject({
      kind: 'off',
      subject: 'service.windows_logon',
    });
  });

  it('Windows s4u with the user unknown: off, because the task needs the user', () => {
    expect(decide('win32', { windows_logon: 's4u' }, null)).toMatchObject({ kind: 'off' });
    expect(decide('win32', { windows_logon: 's4u' }, '')).toMatchObject({ kind: 'off' });
  });

  it('another system has no adapter and no policy', () => {
    expect(decide('freebsd', {})).toBeUndefined();
  });

  it('every off says what goes on (the scheduler of the daemon fires) and holds no path', () => {
    const offs = [
      decide('linux', { linux_scope: 'system' }),
      decide('darwin', {}),
      decide('win32', { windows_logon: 'password' }),
    ];
    for (const off of offs) {
      expect(off?.kind).toBe('off');
      const detail = off?.kind === 'off' ? off.detail : '';
      expect(detail).toContain('scheduler of the daemon fires the schedules');
      expect(detail).not.toMatch(/\/home\/|\/Users\/|C:\\/);
    }
  });
});

describe('windowsUserId', () => {
  it('is DOMAIN\\user, the user alone with no domain, and nothing with no user', () => {
    expect(windowsUserId({ USERNAME: 'a', USERDOMAIN: 'H' })).toBe('H\\a');
    expect(windowsUserId({ USERNAME: 'a' })).toBe('a');
    expect(windowsUserId({ USERNAME: 'a', USERDOMAIN: '' })).toBe('a');
    expect(windowsUserId({ USERDOMAIN: 'H' })).toBeUndefined();
    expect(windowsUserId({})).toBeUndefined();
  });
});
