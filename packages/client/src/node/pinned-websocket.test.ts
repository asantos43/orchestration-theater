// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { PIN_NOT_APPLICABLE } from './pinned-fetch.js';
import { pinnedWebSocket } from './pinned-websocket.js';

/**
 * The pure parts of the pinned `WebSocket` (Phase 12, P21c, A6). The part that needs a TLS server (the
 * match, and the mismatch that sends no byte, the ticket in the URL included) runs against the
 * certificate of the real daemon in `packages/daemon/src/api/remote/vpn.e2e.test.ts`.
 */

const HEX = 'ab'.repeat(32);

describe('pinnedWebSocket', () => {
  it('refuses an address that is not wss, before any connection', () => {
    const Socket = pinnedWebSocket(HEX);
    expect(() => new Socket('ws://127.0.0.1:9/v1/chat?ticket=x')).toThrow(
      expect.objectContaining({ name: 'PinnedFetchError', code: PIN_NOT_APPLICABLE }) as Error,
    );
  });

  it('refuses a pin that is not a SHA-256, so it never falls back to trusting anything', () => {
    const Socket = pinnedWebSocket('not-a-fingerprint');
    expect(() => new Socket('wss://127.0.0.1:9/v1/chat?ticket=x')).toThrow(
      expect.objectContaining({ code: PIN_NOT_APPLICABLE }) as Error,
    );
  });
});
