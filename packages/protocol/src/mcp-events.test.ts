// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  McpElicitationAnsweredPayloadSchema,
  McpSkillsDigestMismatchPayloadSchema,
  McpTaskFinishedPayloadSchema,
  McpTaskInputRequiredPayloadSchema,
  McpTaskStartedPayloadSchema,
} from './mcp-events.js';

const hex = 'a'.repeat(64);

describe('mcp.task.started', () => {
  const ok = {
    taskId: 't1',
    tool: 'ask_director',
    source: 'framework',
    mode: 'task',
    attemptId: 'play-1/d1/1',
  };

  it('accepts a task of the framework or of a plugin, with the correlation of its attempt', () => {
    expect(McpTaskStartedPayloadSchema.parse(ok)).toEqual(ok);
    const plugin = { ...ok, source: 'plugin', mode: 'auto', playId: 'play-1', demandId: 'd1' };
    expect(McpTaskStartedPayloadSchema.parse(plugin)).toEqual(plugin);
  });

  it('refuses a mode that never makes a task, an unknown source, a missing attempt and extras', () => {
    expect(McpTaskStartedPayloadSchema.safeParse({ ...ok, mode: 'block' }).success).toBe(false);
    expect(McpTaskStartedPayloadSchema.safeParse({ ...ok, source: 'client' }).success).toBe(false);
    expect(McpTaskStartedPayloadSchema.safeParse({ ...ok, attemptId: undefined }).success).toBe(
      false,
    );
    expect(McpTaskStartedPayloadSchema.safeParse({ ...ok, arguments: {} }).success).toBe(false);
  });
});

describe('mcp.task.input_required', () => {
  const ok = { taskId: 't1', tool: 'demo__echo', reason: 'approval', attemptId: 'a1' };

  it('says what the Producer is asked: an approval card or an elicitation', () => {
    expect(McpTaskInputRequiredPayloadSchema.parse(ok)).toEqual(ok);
    expect(McpTaskInputRequiredPayloadSchema.parse({ ...ok, reason: 'elicitation' }).reason).toBe(
      'elicitation',
    );
  });

  it('refuses another reason', () => {
    expect(McpTaskInputRequiredPayloadSchema.safeParse({ ...ok, reason: 'client' }).success).toBe(
      false,
    );
  });
});

describe('mcp.task.finished', () => {
  const ok = {
    taskId: 't1',
    tool: 'demo__echo',
    status: 'completed',
    durationMs: 12,
    attemptId: 'a1',
  };

  it('accepts every last state, `expired` included', () => {
    for (const status of ['completed', 'failed', 'cancelled', 'expired']) {
      expect(McpTaskFinishedPayloadSchema.parse({ ...ok, status }).status).toBe(status);
    }
  });

  it('refuses a state that is not last, a negative or fractional duration', () => {
    for (const bad of [
      { status: 'working' },
      { status: 'input_required' },
      { durationMs: -1 },
      { durationMs: 1.5 },
    ]) {
      expect(McpTaskFinishedPayloadSchema.safeParse({ ...ok, ...bad }).success).toBe(false);
    }
  });
});

describe('mcp.elicitation.answered', () => {
  const ok = { plugin: 'demo', outcome: 'accept', reason: 'approved' };

  it('tells what the plugin got back and why', () => {
    expect(McpElicitationAnsweredPayloadSchema.parse(ok)).toEqual(ok);
    expect(
      McpElicitationAnsweredPayloadSchema.parse({
        plugin: 'demo',
        outcome: 'decline',
        reason: 'unsupported',
      }).reason,
    ).toBe('unsupported');
  });

  it('carries no text of the question and refuses unknown outcomes', () => {
    expect(
      McpElicitationAnsweredPayloadSchema.safeParse({ ...ok, message: 'the question' }).success,
    ).toBe(false);
    expect(
      McpElicitationAnsweredPayloadSchema.safeParse({ ...ok, outcome: 'ignore' }).success,
    ).toBe(false);
  });
});

describe('mcp.skills.digest_mismatch', () => {
  const ok = { bundle: 'acme', role: 'acme/legal', expected: hex, actual: 'b'.repeat(64) };

  it('carries the two digests, never the prompt', () => {
    expect(McpSkillsDigestMismatchPayloadSchema.parse(ok)).toEqual(ok);
    expect(McpSkillsDigestMismatchPayloadSchema.safeParse({ ...ok, text: 'prompt' }).success).toBe(
      false,
    );
  });

  it('refuses a digest that is not a sha256 in hex', () => {
    expect(McpSkillsDigestMismatchPayloadSchema.safeParse({ ...ok, actual: 'xyz' }).success).toBe(
      false,
    );
    expect(
      McpSkillsDigestMismatchPayloadSchema.safeParse({ ...ok, expected: 'A'.repeat(64) }).success,
    ).toBe(false);
  });
});
