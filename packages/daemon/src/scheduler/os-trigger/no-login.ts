// SPDX-License-Identifier: MPL-2.0
import type { OsTriggerLogon } from '@otheater/core';
import type {
  SERVICE_AUTOSTART_MODES,
  SERVICE_LINUX_SCOPE_MODES,
  SERVICE_MACOS_SCOPE_MODES,
  SERVICE_WINDOWS_LOGON_MODES,
} from '../../config.js';

/**
 * What the wake-up trigger of the operating system does when the daemon is the service without a
 * login (Phase 10b, P4; docs/31, D11 and P4; architecture 5.21). Pure: the decision is made from
 * the system and from the `service.*` keys, so every combination is a table of tests.
 *
 * - `user`: nothing changes (`undefined`): the trigger is the user's own, as in Phase 9b. It is the
 *   case of every service that is not `autostart: boot`, and of Linux `user_linger` (`systemd
 *   --user` is up from the boot with linger, so its timer rings with no session; [N] to be measured
 *   in the CI) and of the LaunchAgent of macOS.
 * - `logon`: the task of Windows logs the user on by itself (S4U), so it rings with nobody on.
 * - `off`: the system cannot hold the trigger there without asking for the administrator once for
 *   each schedule (a system timer on Linux, a LaunchDaemon job on macOS) or without a secret the
 *   daemon does not have (the Windows password). The trigger is `off`, the daemon writes
 *   `daemon.notice` `os_trigger_off`, and its own scheduler fires the schedules while it is up
 *   (D11; [proposta] the extension of D11 to Linux `system` and to Windows `password`).
 *
 * The daemon cannot tell by itself that a service started it, so the keys are the signal: a daemon
 * started by hand with `autostart: boot` in the configuration is read as the service. [proposta]
 */
export type OsTriggerNoLogin =
  | { readonly kind: 'logon'; readonly logon: OsTriggerLogon }
  | { readonly kind: 'off'; readonly subject: string; readonly detail: string };

export interface OsTriggerNoLoginInput {
  readonly platform: NodeJS.Platform;
  readonly service: {
    readonly autostart: (typeof SERVICE_AUTOSTART_MODES)[number];
    readonly linux_scope: (typeof SERVICE_LINUX_SCOPE_MODES)[number];
    readonly macos_scope: (typeof SERVICE_MACOS_SCOPE_MODES)[number];
    readonly windows_logon: (typeof SERVICE_WINDOWS_LOGON_MODES)[number];
  };
  /** `DOMAIN\user` of the daemon (Windows). */
  readonly userId?: string | undefined;
}

/** What goes on when the trigger is off (the end of every `os_trigger_off` detail). */
export const FIRES = 'the scheduler of the daemon fires the schedules while it is up';

export function osTriggerNoLogin(input: OsTriggerNoLoginInput): OsTriggerNoLogin | undefined {
  const { service } = input;
  if (service.autostart !== 'boot') return undefined;
  switch (input.platform) {
    case 'linux':
      return service.linux_scope === 'system'
        ? {
            kind: 'off',
            subject: 'service.linux_scope',
            detail: `system: a timer of the system needs the administrator for each schedule; ${FIRES}`,
          }
        : undefined;
    case 'darwin':
      return service.macos_scope === 'launch_daemon'
        ? {
            kind: 'off',
            subject: 'service.macos_scope',
            detail: `launch_daemon: a job of the system needs root for each schedule, and a sleeping Mac is not woken; ${FIRES}`,
          }
        : undefined;
    case 'win32':
      if (service.windows_logon === 'password') {
        return {
          kind: 'off',
          subject: 'service.windows_logon',
          detail: `password: a task with a password needs it at each creation and the daemon does not hold it; ${FIRES}`,
        };
      }
      if (input.userId === undefined || input.userId === '') {
        return {
          kind: 'off',
          subject: 'service.windows_logon',
          detail: `s4u: the user of the daemon (DOMAIN\\user) is not known; ${FIRES}`,
        };
      }
      return { kind: 'logon', logon: { type: 's4u', userId: input.userId } };
    default:
      return undefined;
  }
}

/** `DOMAIN\user` from the environment of a Windows process (as `ot service install` writes it). */
export function windowsUserId(
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  const user = env.USERNAME;
  if (user === undefined || user === '') return undefined;
  const domain = env.USERDOMAIN;
  return domain === undefined || domain === '' ? user : `${domain}\\${user}`;
}
