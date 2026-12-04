// SPDX-License-Identifier: MPL-2.0
import type { NormalizedUpdate } from '@otheater/core';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import { toolDiffSettingsOf, type ToolDiffSettings } from './settings.js';
import { toolDiffForLog } from './tool-diff.js';

/** The diffs of the edit tools as the log keeps them (#570 part 4, N423). */

const secret = 'sk-abcdefghijklmnopqrstuvwxyz0123';
const update: NormalizedUpdate = {
  kind: 'tool_call_update',
  toolCallId: 't1',
  status: 'completed',
  diffs: [
    { path: '/w/a.ts', lines: ['@@ -1 +1,2 @@', '-a', `+key = "${secret}"`, '+b'] },
    { path: '/w/b.ts', lines: ['@@ -0,0 +1 @@', '+c'] },
  ],
};

const settings = (mode: ToolDiffSettings['mode'], maxLines = 200): ToolDiffSettings => ({
  mode,
  maxLines,
});

describe('toolDiffForLog', () => {
  it('masks the shapes of a credential in every mode that keeps the diff', () => {
    for (const mode of ['truncated', 'full'] as const) {
      const out = toolDiffForLog(update, settings(mode));
      const text = JSON.stringify(out);
      expect(text).not.toContain(secret);
      expect(out.kind === 'tool_call_update' ? out.diffs?.[0]?.lines : []).toHaveLength(4);
    }
  });

  it('cuts at tool_diff_max_lines under truncated, and keeps all under full', () => {
    const cut = toolDiffForLog(update, settings('truncated', 3));
    expect(cut.kind === 'tool_call_update' ? cut.diffs : undefined).toEqual([
      { path: '/w/a.ts', lines: ['@@ -1 +1,2 @@', '-a', expect.any(String)], omitted: 1 },
      { path: '/w/b.ts', lines: [], omitted: 2 },
    ]);
    const full = toolDiffForLog(update, settings('full', 3));
    expect(full.kind === 'tool_call_update' ? full.diffs?.[1]?.lines : []).toEqual([
      '@@ -0,0 +1 @@',
      '+c',
    ]);
  });

  it('leaves the diffs out under off, and any other update as it is', () => {
    expect(toolDiffForLog(update, settings('off'))).toEqual({
      kind: 'tool_call_update',
      toolCallId: 't1',
      status: 'completed',
    });
    const text: NormalizedUpdate = {
      kind: 'agent_message_chunk',
      content: { type: 'text', text: secret },
    };
    expect(toolDiffForLog(text, settings('off'))).toBe(text);
  });
});

describe('the config keys events.tool_diff and events.tool_diff_max_lines', () => {
  it('default to truncated and 200, and follow the config', () => {
    const config = parseConfig('backup:\n  when: manual\n');
    expect(config.events.tool_diff).toBe('truncated');
    expect(config.events.tool_diff_max_lines).toBe(200);
    const read = toolDiffSettingsOf(config);
    expect([read.mode, read.maxLines]).toEqual(['truncated', 200]);
  });

  it('accept the three modes and a count, and reject the rest', () => {
    for (const mode of ['truncated', 'full', 'off'] as const) {
      expect(parseConfig(`events:\n  tool_diff: ${mode}\n`).events.tool_diff).toBe(mode);
    }
    expect(parseConfig('events:\n  tool_diff_max_lines: 50\n').events.tool_diff_max_lines).toBe(50);
    expect(() => parseConfig('events:\n  tool_diff: some\n')).toThrow();
    expect(() => parseConfig('events:\n  tool_diff_max_lines: 0\n')).toThrow();
  });
});
