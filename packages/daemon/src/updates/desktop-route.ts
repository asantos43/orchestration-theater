// SPDX-License-Identifier: MPL-2.0
import type { DaemonConfig } from '../config.js';
import type { DesktopRoute } from './apply/coordinator.js';

/**
 * The route of the update to the app, from the configuration IN FORCE (Phase 13, P8b; [proposta]):
 * `app.desktop.update_restart`, `update_quit_timeout`, `update_ask_timeout` and `update_poll`. The
 * fields are getters on the live `config` object, which the hot reload changes in place
 * (`config-hot.ts`), so each read by the coordinator at the moment of the update sees the file as it
 * is now and a change needs no restart of the daemon. `live` and `reopen` are left out: the
 * coordinator then reads the real presence file and opens the real app (the tests give fakes).
 */
export function desktopRouteFromConfig(config: Pick<DaemonConfig, 'app'>): DesktopRoute {
  return {
    get mode() {
      return config.app.desktop.update_restart;
    },
    get quitTimeoutMs() {
      return config.app.desktop.update_quit_timeout;
    },
    get askTimeoutMs() {
      return config.app.desktop.update_ask_timeout;
    },
    get pollMs() {
      return config.app.desktop.update_poll;
    },
  };
}
