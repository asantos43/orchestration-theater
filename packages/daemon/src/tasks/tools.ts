// SPDX-License-Identifier: MPL-2.0
import type { Store } from '@otheater/core';
import { z } from 'zod';
import { ToolFailure, type ToolCall, type ToolHandlers } from '../mcp/handlers.js';
import type { TaskService } from './service.js';

const PromoteInputSchema = z.strictObject({
  /** What the chat becomes. Only `task` is built; a project is for later. */
  type: z.enum(['task', 'project']).default('task'),
  name: z.string().trim().min(1).max(120),
  /** What the task is for, in a line or two, for the Producer who confirms. */
  summary: z.string().max(2000).optional(),
  /** The first definition of the task, when the chat already knows it. */
  definition: z.record(z.string(), z.json()).optional(),
});

const RunInputSchema = z.strictObject({
  taskId: z.string().min(1).max(256),
  inputs: z.record(z.string(), z.json()).optional(),
});

/**
 * The tools of the tasks (Phase 9b, P8; architecture 5.20) that the Director has: `promote` leaves a
 * draft to turn the chat into a task, `run_task` starts a run. The server is up before the tasks are
 * (the daemon builds the handlers early), so the service is bound late: until then a call answers
 * `unavailable`.
 */
export class TaskTools {
  #service: TaskService | undefined;

  constructor(private readonly store: Pick<Store, 'plays'>) {}

  /** Registers the handlers of `promote` and `run_task`. */
  register(handlers: ToolHandlers): void {
    handlers.register('promote', (call) => this.#promote(call));
    handlers.register('run_task', (call) => this.#runTask(call));
  }

  /** Gives the tools the service they call. */
  bind(service: TaskService): void {
    this.#service = service;
  }

  #serviceOf(): TaskService {
    if (this.#service === undefined) {
      throw new ToolFailure('unavailable', 'The tasks are not up yet; try again in a moment.');
    }
    return this.#service;
  }

  async #promote(call: ToolCall): Promise<{ draftId: string }> {
    const input = parse(PromoteInputSchema, call.input);
    if (input.type === 'project') {
      throw new ToolFailure(
        'not_supported',
        'Only a task can be made from a chat for now; a project is not built.',
      );
    }
    const { playId } = call.caller.correlation;
    const play = playId === undefined ? undefined : await this.store.plays.get(playId);
    if (play === undefined) {
      throw new ToolFailure('scenario_required', 'This session is not in a play of a chat.');
    }
    const draft = await this.#serviceOf().promote({
      originScenarioId: play.scenarioId,
      name: input.name,
      ...(input.summary === undefined ? {} : { summary: input.summary }),
      ...(input.definition === undefined ? {} : { definition: input.definition }),
      playId: play.id,
    });
    return { draftId: draft.draftId };
  }

  async #runTask(call: ToolCall): Promise<{ runId: string }> {
    const input = parse(RunInputSchema, call.input);
    const started = await this.#serviceOf().run({
      taskId: input.taskId,
      ...(input.inputs === undefined ? {} : { inputs: input.inputs }),
    });
    return { runId: started.runId };
  }
}

function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ToolFailure('invalid_input', parsed.error.issues[0]?.message ?? 'invalid input');
  }
  return parsed.data;
}
