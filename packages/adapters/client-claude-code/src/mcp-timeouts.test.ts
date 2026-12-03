// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { mcpTimeoutEnv, withMcpTimeouts } from './mcp-timeouts.js';

describe('mcp_timeouts (#563)', () => {
  it('set gives both deadlines in ms, the idle one capped by the tool one; keep gives nothing', () => {
    expect(mcpTimeoutEnv({ mode: 'set', toolMs: 1_800_000, idleMs: 600_000 })).toEqual({
      MCP_TOOL_TIMEOUT: '1800000',
      CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: '600000',
    });
    expect(mcpTimeoutEnv({ mode: 'set', toolMs: 60_000, idleMs: 600_000 })).toEqual({
      MCP_TOOL_TIMEOUT: '60000',
      CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: '60000',
    });
    expect(mcpTimeoutEnv({ mode: 'set', toolMs: 60_000, idleMs: 0 })).toMatchObject({
      CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: '0',
    });
    expect(mcpTimeoutEnv({ mode: 'keep', toolMs: 1, idleMs: 1 })).toEqual({});
    expect(mcpTimeoutEnv(undefined)).toEqual({});
  });

  it('a variable the operator passes wins, in any case', () => {
    const timeouts = { mode: 'set', toolMs: 1_800_000, idleMs: 600_000 } as const;
    expect(withMcpTimeouts({ PATH: '/bin', mcp_tool_timeout: '5' }, timeouts)).toEqual({
      PATH: '/bin',
      mcp_tool_timeout: '5',
      CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: '600000',
    });
  });
});
