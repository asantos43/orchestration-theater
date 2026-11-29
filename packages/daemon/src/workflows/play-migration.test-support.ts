// SPDX-License-Identifier: MPL-2.0
// Shared by the tests of the play on the engine (P10c) and by the acceptance of Phase 11b (P16).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, vi } from 'vitest';
import type { PlayState } from '../pipeline/definitions.js';
import { Model } from '../pipeline/model-fixture.js';
import { loadPlayDefinition } from './definitions/play-definition.js';
import { publish, SCENARIO, type World } from './runtime.test-support.js';
import type { WorkflowRuntime } from './runtime.js';
import type { PlayStageHost } from './steps/play/index.js';
import type { StepResult } from './steps/types.js';

export const PLAY_21 = fileURLToPath(new URL('./fixtures/play-2.1.yaml', import.meta.url));

/** The `play.yaml` as the engine reads it (or the text given); throws when it does not validate. */
export function load(text?: string) {
  const loaded = loadPlayDefinition(text);
  if (!loaded.ok) throw new Error(loaded.problems.join('\n'));
  return loaded.workflow.definition as unknown as { id: string; version: string };
}

/** The text of the fixture play 2.1.0. */
export function play21Text(): string {
  return readFileSync(PLAY_21, 'utf8');
}

const OUTPUTS: Partial<Record<PlayState, Record<string, unknown>>> = {
  PLANNING: { has_open_questions: false },
  REVIEWING_PLAN: { approved: true },
  SCRIPTING: { valid: true },
  REVIEWING_SCRIPT: { approved: true },
  EXECUTING: { outcome: 'completed' },
  INTEGRATING: { ok: true },
  CRITIQUING: { approved: true },
  DELIVERING: { outcome: 'delivered' },
};

/** A host that holds the stage `gate` until `release()`, and answers the others at once. */
export function makeHost(gate: PlayState) {
  const stages: PlayState[] = [];
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const host: PlayStageHost = {
    contextOf: () => {
      const model = new Model();
      model.send({ type: 'START' });
      return Promise.resolve(model.context);
    },
    runStage: async (call): Promise<StepResult> => {
      stages.push(call.state);
      if (call.state === gate) {
        // A stage of the real host ends when the run is stopped; this one does the same.
        const aborted = new Promise<'aborted'>((resolve) => {
          call.signal.addEventListener('abort', () => {
            resolve('aborted');
          });
        });
        if ((await Promise.race([held.then(() => 'released' as const), aborted])) === 'aborted') {
          return { kind: 'cancelled', reason: 'aborted' };
        }
      }
      return { kind: 'done', output: OUTPUTS[call.state] ?? {} } as StepResult;
    },
  };
  return {
    host,
    stages,
    release: () => {
      release();
    },
  };
}

/** Both versions are published, and a run is born in 2.0.0 and held in the review of the plan. */
export async function startHeld(world: World, runtime: WorkflowRuntime, stages: PlayState[]) {
  publish(world, load());
  publish(world, load(play21Text()));
  const started = await runtime.start({
    runId: 'play-1',
    scenarioId: SCENARIO,
    definition: load(),
  });
  expect(started.ok).toBe(true);
  await vi.waitFor(() => {
    expect(stages).toContain('REVIEWING_PLAN');
  });
}
