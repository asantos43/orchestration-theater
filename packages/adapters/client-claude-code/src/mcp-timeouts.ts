// SPDX-License-Identifier: MPL-2.0

/**
 * [proposta] key `clients.claude-code.mcp_timeouts.mode` (#563): `set` (default) gives Claude Code
 * the deadlines of {@link ClaudeMcpTimeouts} for an MCP tool call; `keep` leaves the client's own.
 */
export const MCP_TIMEOUT_MODES = ['set', 'keep'] as const;
export type McpTimeoutMode = (typeof MCP_TIMEOUT_MODES)[number];

/** `clients.claude-code.mcp_timeouts` once parsed (milliseconds). */
export interface ClaudeMcpTimeouts {
  readonly mode: McpTimeoutMode;
  /** `MCP_TOOL_TIMEOUT`: the longest a tool call may take. */
  readonly toolMs: number;
  /** `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`: the longest a call may stay silent. `0` turns it off. */
  readonly idleMs: number;
}

/** The variable of the whole tool call. [S: Claude Code documentation and issues, see below] */
export const MCP_TOOL_TIMEOUT_ENV = 'MCP_TOOL_TIMEOUT';
/** The variable of the silence of a call over HTTP (since 2.1.187). [S] */
export const MCP_TOOL_IDLE_TIMEOUT_ENV = 'CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT';

/**
 * The variables that give Claude Code the deadlines of a long framework tool call such as
 * `consult` (#563). Claude Code ends an HTTP MCP call that stays silent past its idle timeout
 * (5 minutes by default; a progress notification restarts the window; capped by
 * `MCP_TOOL_TIMEOUT`) [S: anthropics/claude-code issues 20335, 36221 and 70441, read on
 * 2026-12-02]. The daemon's heartbeat (`mcp.progress`) keeps the call alive; these deadlines are
 * the ceiling. `keep` returns nothing. The idle deadline never exceeds the tool deadline.
 */
export function mcpTimeoutEnv(timeouts: ClaudeMcpTimeouts | undefined): Record<string, string> {
  if (timeouts === undefined || timeouts.mode === 'keep') return {};
  const tool = Math.max(1, Math.round(timeouts.toolMs));
  const idle = Math.min(Math.max(0, Math.round(timeouts.idleMs)), tool);
  return { [MCP_TOOL_TIMEOUT_ENV]: String(tool), [MCP_TOOL_IDLE_TIMEOUT_ENV]: String(idle) };
}

/**
 * `env` with the variables of {@link mcpTimeoutEnv} added beneath it: a variable the operator
 * already passes (`clients.claude-code.env`, `env_allow`) wins. Names compare in upper case, as
 * on Windows.
 */
export function withMcpTimeouts(
  env: Readonly<Record<string, string>>,
  timeouts: ClaudeMcpTimeouts | undefined,
): Record<string, string> {
  const present = new Set(Object.keys(env).map((key) => key.toUpperCase()));
  const defaults = Object.entries(mcpTimeoutEnv(timeouts)).filter(([key]) => !present.has(key));
  return { ...Object.fromEntries(defaults), ...env };
}
