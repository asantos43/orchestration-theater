// SPDX-License-Identifier: MPL-2.0

/**
 * `mcp.progress` (#563; config.ts `MCP_PROGRESS_MODES`): what the server sends while a tool call
 * lasts. `auto`: `notifications/progress` when the call carries a `progressToken`, a
 * `notifications/message` otherwise; `progress`: only the first; `off`: nothing.
 */
export type McpProgressMode = 'auto' | 'progress' | 'off';

/** `mcp.progress.mode` and `mcp.progress.interval` (ms). */
export interface McpProgressSettings {
  readonly mode: McpProgressMode;
  readonly intervalMs: number;
}

/** A notification the server sends in the stream of the request it relates to. */
export interface RelatedNotification {
  readonly method: string;
  readonly params?: Record<string, unknown>;
}

/** The part of the request context the heartbeat needs (`ctx.mcpReq` of the SDK). */
export interface HeartbeatRequest {
  readonly _meta?: { readonly progressToken?: string | number | undefined } | undefined;
  readonly notify: (notification: RelatedNotification) => Promise<void>;
}

/** The logger name of the `notifications/message` the heartbeat sends without a `progressToken`. */
export const HEARTBEAT_LOGGER = 'otheater';

/**
 * Runs `work` and, every `intervalMs` while it lasts, tells the client the call is alive.
 *
 * Why (#563): a framework tool such as `consult` can hold its call for minutes. Claude Code waits
 * for an HTTP MCP response with a fixed fetch timeout and drops a call that stays silent past its
 * idle timeout [S: issues of anthropics/claude-code]. A notification before the result makes the
 * SDK answer the request as an SSE stream (`responseMode: auto` of `@modelcontextprotocol/server`
 * 2.4.0 [V: its types]), so the headers leave at once; a progress notification also counts as
 * activity for the idle timeout [S]. A failed notification never fails the call: `onError` hears it.
 */
export async function withHeartbeat<T>(
  request: HeartbeatRequest | undefined,
  settings: McpProgressSettings,
  label: string,
  work: () => Promise<T>,
  onError?: (error: unknown) => void,
): Promise<T> {
  if (request === undefined || settings.mode === 'off' || settings.intervalMs <= 0) {
    return await work();
  }
  const token = request._meta?.progressToken;
  if (token === undefined && settings.mode === 'progress') return await work();
  let beats = 0;
  const timer = setInterval(() => {
    beats += 1;
    const seconds = Math.round((beats * settings.intervalMs) / 1000);
    const message = `${label} is still running (${String(seconds)}s)`;
    const notification: RelatedNotification =
      token === undefined
        ? {
            method: 'notifications/message',
            params: { level: 'info', logger: HEARTBEAT_LOGGER, data: message },
          }
        : {
            method: 'notifications/progress',
            params: { progressToken: token, progress: beats, message },
          };
    request.notify(notification).catch((error: unknown) => onError?.(error));
  }, settings.intervalMs);
  timer.unref();
  try {
    return await work();
  } finally {
    clearInterval(timer);
  }
}
