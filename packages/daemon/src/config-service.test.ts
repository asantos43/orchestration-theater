// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  parseConfig,
  SERVICE_AUTOSTART_MODES,
  SERVICE_CONSOLE_MODES,
  SERVICE_ELEVATE_MODES,
  SERVICE_LINUX_SCOPE_MODES,
  SERVICE_MACOS_SCOPE_MODES,
  SERVICE_RESTART_MODES,
  SERVICE_UNATTENDED_SUBSCRIPTIONS_MODES,
  SERVICE_WINDOWS_LOGON_MODES,
  TUI_START_DAEMON_MODES,
} from './config.js';

/** The `service` and `tui` sections of the configuration (Phase 10, P3). */
describe('config: service and tui', () => {
  it('has the conservative defaults', () => {
    const config = parseConfig('');
    expect(config.service).toEqual({
      restart: 'on_failure',
      autostart: 'logon',
      console: 'hidden',
      elevate: 'run',
      elevate_timeout: 120_000,
      windows_logon: 's4u',
      linux_scope: 'user_linger',
      macos_scope: 'launch_daemon',
      unattended_subscriptions: 'allow',
    });
    expect(config.tui).toEqual({ start_daemon: 'service', start_timeout: 15_000 });
  });

  it('accepts every mode of every key', () => {
    for (const restart of SERVICE_RESTART_MODES) {
      expect(parseConfig(`service:\n  restart: ${restart}\n`).service.restart).toBe(restart);
    }
    for (const autostart of SERVICE_AUTOSTART_MODES) {
      expect(parseConfig(`service:\n  autostart: ${autostart}\n`).service.autostart).toBe(
        autostart,
      );
    }
    for (const mode of SERVICE_CONSOLE_MODES) {
      expect(parseConfig(`service:\n  console: ${mode}\n`).service.console).toBe(mode);
    }
    // The keys of the service without a login (Phase 10b, P2).
    expect(SERVICE_AUTOSTART_MODES).toContain('boot');
    for (const mode of SERVICE_ELEVATE_MODES) {
      expect(parseConfig(`service:\n  elevate: ${mode}\n`).service.elevate).toBe(mode);
    }
    for (const mode of SERVICE_WINDOWS_LOGON_MODES) {
      expect(parseConfig(`service:\n  windows_logon: ${mode}\n`).service.windows_logon).toBe(mode);
    }
    for (const mode of SERVICE_LINUX_SCOPE_MODES) {
      expect(parseConfig(`service:\n  linux_scope: ${mode}\n`).service.linux_scope).toBe(mode);
    }
    for (const mode of SERVICE_MACOS_SCOPE_MODES) {
      expect(parseConfig(`service:\n  macos_scope: ${mode}\n`).service.macos_scope).toBe(mode);
    }
    for (const mode of SERVICE_UNATTENDED_SUBSCRIPTIONS_MODES) {
      expect(
        parseConfig(`service:\n  unattended_subscriptions: ${mode}\n`).service
          .unattended_subscriptions,
      ).toBe(mode);
    }
    expect(parseConfig('service:\n  elevate_timeout: 30s\n').service.elevate_timeout).toBe(30_000);
    for (const mode of TUI_START_DAEMON_MODES) {
      expect(parseConfig(`tui:\n  start_daemon: ${mode}\n`).tui.start_daemon).toBe(mode);
    }
    expect(parseConfig('tui:\n  start_timeout: 30s\n').tui.start_timeout).toBe(30_000);
  });

  it('rejects a mode it does not know and a key it does not know', () => {
    expect(() => parseConfig('service:\n  restart: sometimes\n')).toThrow();
    expect(() => parseConfig('service:\n  extra: 1\n')).toThrow();
    expect(() => parseConfig('service:\n  autostart: always\n')).toThrow();
    expect(() => parseConfig('service:\n  elevate: maybe\n')).toThrow();
    expect(() => parseConfig('service:\n  elevate_timeout: soon\n')).toThrow();
    expect(() => parseConfig('service:\n  windows_logon: token\n')).toThrow();
    expect(() => parseConfig('service:\n  linux_scope: user\n')).toThrow();
    expect(() => parseConfig('service:\n  macos_scope: system\n')).toThrow();
    expect(() => parseConfig('service:\n  unattended_subscriptions: ask\n')).toThrow();
    expect(() => parseConfig('tui:\n  start_daemon: maybe\n')).toThrow();
    expect(() => parseConfig('tui:\n  start_timeout: soon\n')).toThrow();
  });
});
