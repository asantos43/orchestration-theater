// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  DeliveryHeldPayloadSchema,
  WORKFLOW_PLAY_CANCEL_OUTCOMES,
  WORKFLOW_PLAY_CONDUCTOR_LOSSES,
  WORKFLOW_PUSH_REFUSALS,
  WorkflowPlayCancelledPayloadSchema,
  WorkflowPlayConductorLostPayloadSchema,
  WorkflowPushCompletedPayloadSchema,
  WorkflowPushRefusedPayloadSchema,
} from './workflow-play-events.js';

describe('workflow.play.cancelled payload', () => {
  const valid = { runId: 'run-1', node: 'work', play: 'play-1a2b3c4d', outcome: 'cancelled' };
  const parse = (value: unknown) => WorkflowPlayCancelledPayloadSchema.safeParse(value);

  it('takes every outcome and an optional detail', () => {
    for (const outcome of WORKFLOW_PLAY_CANCEL_OUTCOMES) {
      expect(parse({ ...valid, outcome }).success).toBe(true);
    }
    expect(parse({ ...valid, outcome: 'failed', detail: 'the runner is gone' }).success).toBe(true);
  });

  it('refuses a missing field, another outcome, a long detail and an extra field', () => {
    expect(parse({ ...valid, play: undefined }).success).toBe(false);
    expect(parse({ ...valid, outcome: 'ignored' }).success).toBe(false);
    expect(parse({ ...valid, detail: 'x'.repeat(501) }).success).toBe(false);
    expect(parse({ ...valid, extra: 1 }).success).toBe(false);
  });
});

describe('workflow.play.conductor_lost payload (P20)', () => {
  const valid = { conductor: 'conductor-play-1', reason: 'diverged' };
  const parse = (value: unknown) => WorkflowPlayConductorLostPayloadSchema.safeParse(value);

  it('takes every reason and the optional fields', () => {
    for (const reason of WORKFLOW_PLAY_CONDUCTOR_LOSSES) {
      expect(parse({ ...valid, reason }).success).toBe(true);
    }
    expect(
      parse({ ...valid, node: 'scripting', expected: 'SCRIPTING', actual: 'AWAITING_PRODUCER' })
        .success,
    ).toBe(true);
  });

  it('refuses a missing field, another reason, a long detail and an extra field', () => {
    expect(parse({ ...valid, conductor: undefined }).success).toBe(false);
    expect(parse({ ...valid, reason: 'lost' }).success).toBe(false);
    expect(parse({ ...valid, detail: 'x'.repeat(501) }).success).toBe(false);
    expect(parse({ ...valid, extra: 1 }).success).toBe(false);
  });
});

describe('delivery.held payload (P10f-b)', () => {
  const valid = {
    playId: 'play-1',
    scenarioId: 'scenario-1',
    branch: 'otheater/play-1',
    base: 'main',
    head: 'a'.repeat(40),
  };
  const parse = (value: unknown) => DeliveryHeldPayloadSchema.safeParse(value);

  it('takes the branch, its base and its head', () => {
    expect(parse(valid).success).toBe(true);
  });

  it('refuses a missing field, an empty one and an extra field', () => {
    expect(parse({ ...valid, head: undefined }).success).toBe(false);
    expect(parse({ ...valid, base: '' }).success).toBe(false);
    expect(parse({ ...valid, extra: 1 }).success).toBe(false);
  });
});

describe('workflow.push.completed payload (P10f-b)', () => {
  const valid = {
    runId: 'run-1',
    node: 'push',
    target: 'pr_branch',
    play: 'play-1',
    branch: 'fix-it',
    sha: 'b'.repeat(40),
    pr: 7,
  };
  const parse = (value: unknown) => WorkflowPushCompletedPayloadSchema.safeParse(value);

  it('takes both targets and an optional attempt', () => {
    expect(parse(valid).success).toBe(true);
    expect(parse({ ...valid, target: 'pr' }).success).toBe(true);
    expect(parse({ ...valid, attempt: 2 }).success).toBe(true);
  });

  it('refuses another target, a pull request below one, an attempt of zero and an extra field', () => {
    expect(parse({ ...valid, target: 'main' }).success).toBe(false);
    expect(parse({ ...valid, pr: 0 }).success).toBe(false);
    expect(parse({ ...valid, attempt: 0 }).success).toBe(false);
    expect(parse({ ...valid, extra: 1 }).success).toBe(false);
  });
});

describe('workflow.push.refused payload (P10f-b)', () => {
  const valid = {
    runId: 'run-1',
    node: 'push',
    target: 'pr_branch',
    play: 'play-1',
    reason: 'pr_moved',
  };
  const parse = (value: unknown) => WorkflowPushRefusedPayloadSchema.safeParse(value);

  it('takes every reason, the pull request and a detail', () => {
    for (const reason of WORKFLOW_PUSH_REFUSALS) {
      expect(parse({ ...valid, reason }).success).toBe(true);
    }
    expect(parse({ ...valid, pr: 3, detail: 'the branch moved' }).success).toBe(true);
  });

  it('refuses another reason, a long detail and an extra field', () => {
    expect(parse({ ...valid, reason: 'because' }).success).toBe(false);
    expect(parse({ ...valid, detail: 'x'.repeat(501) }).success).toBe(false);
    expect(parse({ ...valid, extra: 1 }).success).toBe(false);
  });
});
