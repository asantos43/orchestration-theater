// SPDX-License-Identifier: MPL-2.0
import {
  NOTIFIER_PORT_VERSION,
  type NotificationChannel,
  type NotificationDelivery,
  type NotificationSeverity,
  type ParsedNotificationMessage,
} from '@otheater/core';
import type { NotificationOsMode } from '../config.js';
import { execRunner, type CommandRunner } from '../service/command-runner.js';

/** The name the notifications of the daemon carry in the system of the user. */
export const OS_NOTIFICATION_APP_NAME = 'OTheater';

/** The command of one system, ready for `execFile`: the program and its arguments, never a shell line. */
export interface OsNotificationCommand {
  readonly command: string;
  readonly args: readonly string[];
}

/** What the environment variables say about a graphical session of the user (Linux). */
const LINUX_SESSION_VARIABLES = ['DISPLAY', 'WAYLAND_DISPLAY', 'DBUS_SESSION_BUS_ADDRESS'] as const;

/**
 * Whether there is a graphical session to show a notification in. [proposta] On Linux, one of
 * `DISPLAY`, `WAYLAND_DISPLAY` or `DBUS_SESSION_BUS_ADDRESS` is set and not empty. macOS and
 * Windows are taken as having one: the daemon of the user runs in the session of the user there
 * ([N] not checked on those systems; a service in session 0 of Windows would not show the toast).
 */
export function hasGraphicalSession(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  if (platform === 'linux') {
    return LINUX_SESSION_VARIABLES.some((name) => (env[name] ?? '') !== '');
  }
  return platform === 'darwin' || platform === 'win32';
}

/** Control characters out (they break a notification and hide text); a line break becomes a space. */
function plain(text: string): string {
  return (
    text
      .replace(/[\r\n\u2028\u2029]+/g, ' ')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
      .trim()
  );
}

/** The text between the double quotes of an AppleScript string: `\` and `"` escaped. */
export function escapeAppleScript(text: string): string {
  return plain(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

const LINUX_URGENCY: Readonly<Record<NotificationSeverity, string>> = {
  info: 'low',
  warning: 'normal',
  error: 'critical',
};

/**
 * `notify-send` with the arguments in an array. `--` ends the options, so a title that starts with
 * `-` is text, not a flag. [proposta] The urgency follows the severity.
 */
export function linuxCommand(message: ParsedNotificationMessage): OsNotificationCommand {
  return {
    command: 'notify-send',
    args: [
      `--app-name=${OS_NOTIFICATION_APP_NAME}`,
      `--urgency=${LINUX_URGENCY[message.severity]}`,
      '--',
      plain(message.title),
      plain(message.body),
    ],
  };
}

/**
 * `osascript -e 'display notification "<body>" with title "<title>"'`. The text goes into the
 * AppleScript string with `\` and `"` escaped, in one argument of `execFile` (no shell).
 */
export function macCommand(message: ParsedNotificationMessage): OsNotificationCommand {
  const script =
    `display notification "${escapeAppleScript(message.body)}" ` +
    `with title "${escapeAppleScript(message.title)}"`;
  return { command: 'osascript', args: ['-e', script] };
}

/**
 * The PowerShell script of the toast. The texts enter as base64 (an alphabet with no quote and no
 * `$`), decoded inside the script, and the XML is filled through `InnerText`, which escapes it: no
 * text of the message can become code. The script itself goes in `-EncodedCommand`.
 */
export function windowsScript(message: ParsedNotificationMessage): string {
  const b64 = (text: string): string => Buffer.from(plain(text), 'utf8').toString('base64');
  return [
    "$ErrorActionPreference = 'Stop'",
    `$title = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(message.title)}'))`,
    `$body = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(message.body)}'))`,
    '[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]',
    '[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]',
    '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
    `$xml.LoadXml('<toast><visual><binding template="ToastGeneric"><text/><text/></binding></visual></toast>')`,
    "$texts = $xml.GetElementsByTagName('text')",
    '$texts.Item(0).InnerText = $title',
    '$texts.Item(1).InnerText = $body',
    '$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)',
    `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${OS_NOTIFICATION_APP_NAME}').Show($toast)`,
  ].join('\n');
}

/** `powershell.exe` with the script encoded in UTF-16LE base64, as `-EncodedCommand` wants. */
export function windowsCommand(message: ParsedNotificationMessage): OsNotificationCommand {
  return {
    command: 'powershell.exe',
    args: [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(windowsScript(message), 'utf16le').toString('base64'),
    ],
  };
}

/** The command for a platform, or `undefined` when the system has no way to show one. */
export function osNotificationCommand(
  platform: NodeJS.Platform,
  message: ParsedNotificationMessage,
): OsNotificationCommand | undefined {
  if (platform === 'linux') return linuxCommand(message);
  if (platform === 'darwin') return macCommand(message);
  if (platform === 'win32') return windowsCommand(message);
  return undefined;
}

export interface OsNotificationChannelOptions {
  /** `notification.os`; read on each delivery so a change of the configuration is seen. */
  readonly mode: () => NotificationOsMode;
  /** How the program runs. Tests give a fake: nothing but the default ever reaches the system. */
  readonly runner?: CommandRunner | undefined;
  readonly platform?: NodeJS.Platform | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  /** The deadline of the program (`notification.timeout`); `10_000` by default. */
  readonly timeoutMs?: number | undefined;
}

const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * The `os` channel of the `Notifier` (architecture 5.15): `notify-send` on Linux, `osascript` on
 * macOS and a PowerShell toast on Windows. [proposta] Without a graphical session (mode
 * `when_graphical`) the channel is skipped with `no_session`, and the dispatcher writes the event;
 * mode `off` gives no delivery. A program that is not there is `unsupported`, one that ends with a
 * code is `failed`. [N] The macOS and Windows commands were never run on those systems.
 */
export function createOsNotificationChannel(
  options: OsNotificationChannelOptions,
): NotificationChannel {
  const runner = options.runner ?? execRunner;
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    id: 'os',
    implements: { port: 'Notifier', range: `^${NOTIFIER_PORT_VERSION}` },
    channel: 'os',
    async deliver(message: ParsedNotificationMessage): Promise<readonly NotificationDelivery[]> {
      const mode = options.mode();
      if (mode === 'off') return [];
      if (mode === 'when_graphical' && !hasGraphicalSession(platform, env)) {
        return [
          {
            channel: 'os',
            status: 'failed',
            reason: 'no_session',
            detail: 'no graphical session was found',
          },
        ];
      }
      const built = osNotificationCommand(platform, message);
      if (built === undefined) {
        return [
          {
            channel: 'os',
            status: 'failed',
            reason: 'unsupported',
            detail: `no notification command for ${platform}`,
          },
        ];
      }
      const result = await runner(built.command, built.args, { timeoutMs });
      if (result.spawnFailed === true) {
        const missing = /ENOENT|EACCES|not found/i.test(result.stderr);
        return [
          {
            channel: 'os',
            status: 'failed',
            reason: missing ? 'unsupported' : 'failed',
            detail: missing
              ? `${built.command} is not available`
              : `${built.command} could not be run`,
          },
        ];
      }
      if (result.code !== 0) {
        return [
          {
            channel: 'os',
            status: 'failed',
            reason: 'failed',
            detail: `${built.command} ended with code ${String(result.code)}`,
          },
        ];
      }
      return [{ channel: 'os', status: 'sent' }];
    },
  };
}
