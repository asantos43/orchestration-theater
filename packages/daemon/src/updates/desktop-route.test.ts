// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import { applyHotSections } from '../config-hot.js';
import { desktopRouteFromConfig } from './desktop-route.js';

describe('the route of the update to the app, from the configuration (Phase 13, P8b)', () => {
  it('has the defaults of the keys, and leaves the presence file and the reopen to the coordinator', () => {
    const route = desktopRouteFromConfig(parseConfig(''));
    expect(route.mode).toBe('idle');
    expect(route.quitTimeoutMs).toBe(60_000);
    expect(route.askTimeoutMs).toBe(300_000);
    expect(route.pollMs).toBe(500);
    expect(route.live).toBeUndefined();
    expect(route.reopen).toBeUndefined();
  });

  it('reads the keys of the file', () => {
    const route = desktopRouteFromConfig(
      parseConfig(
        'app:\n  desktop:\n    update_restart: ask\n    update_quit_timeout: 90s\n    update_ask_timeout: 10m\n    update_poll: 250ms\n',
      ),
    );
    expect(route).toMatchObject({
      mode: 'ask',
      quitTimeoutMs: 90_000,
      askTimeoutMs: 600_000,
      pollMs: 250,
    });
  });

  it('follows a reload of the configuration: the same route sees the new values at the next read', () => {
    const live = parseConfig('app:\n  desktop:\n    update_restart: idle\n');
    const route = desktopRouteFromConfig(live);
    expect(route.mode).toBe('idle');
    const next = parseConfig(
      'app:\n  desktop:\n    update_restart: next_start\n    update_quit_timeout: 30s\n    update_ask_timeout: 2m\n    update_poll: 1s\n',
    );
    applyHotSections(live, next, ['app.desktop.update_restart']);
    expect(route).toMatchObject({
      mode: 'next_start',
      quitTimeoutMs: 30_000,
      askTimeoutMs: 120_000,
      pollMs: 1_000,
    });
  });
});
