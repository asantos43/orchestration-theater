// SPDX-License-Identifier: MPL-2.0
import { stat, realpath } from 'node:fs/promises';
import { isAbsolute, join, sep } from 'node:path';
import type { JsonObject, JsonValue, ProcessLauncher } from '@otheater/core';
import { buildDaemonEvent, type WorkflowCodeRefusal } from '@otheater/protocol';
import {
  checkAgentOutput,
  durationMs,
  relativePathProblem,
  type FieldType,
} from '@otheater/workflows';
import type { CommandConfiner } from '../../sandbox-wiring.js';
import { runCommand } from '../../tools/run-command.js';
import { EffectFailed, runEffect } from '../../workspace/effects.js';
import { verifyCode, WORKFLOW_EFFECT_TYPES } from '../effects.js';
import { toJsonValue } from './support.js';
import type { StepContext, StepResult, StepRunner } from './types.js';

/**
 * The `code` step (Phase 9b, P2; architecture 5.20, "Passos tipados"): runs a script of the task or
 * workflow folder, with no model, under the `ProcessLauncher` port and the sandbox of the local
 * tools. [proposta] Everything below; the architecture fixes only that there is no model, that the
 * script comes from the folder of the task or of the workflow with a relative path and no `..`,
 * that there is an idempotency key and a timeout, and that the outputs go to the context of the step.
 *
 * - The folder: `from: task` (the default) is the folder of the project of the run (the scenario's
 *   `folder`); `from: workflow` is `<data>/workflows/<id>/`. The script runs with the project folder
 *   as its working directory in both cases.
 * - The path is checked again with the folder in hand: the real path of the file must stay inside
 *   the real path of the folder (a link out of it is refused), and it must be a file.
 * - No script runs by its own mode bits: the program comes from `workflows.runtime.code.interpreters`
 *   by the extension; with none the script is refused (`interpreter`).
 * - The environment is the one of the local tools (`tools.env_inherit`, `tools.env_allow`) plus
 *   `OT_IDEMPOTENCY_KEY` (the effective key of the journal record of the visit), `OT_RUN_ID` and
 *   `OT_NODE` (and `OT_RUN_DIR`, the folder of the run, for a run of a task). Nothing from the definition goes in the environment.
 * - With no sandbox, `workflows.runtime.code.unconfined` decides: `allow` runs it, the way the local
 *   tools run their commands, and writes `workflow.code.unconfined`; `refuse` does not run it and
 *   writes `workflow.code.refused` (`unconfined`). A sandbox that cannot wrap the launch refuses the
 *   run too: the script never runs outside the sandbox that was asked for.
 * - The run goes through the journal (`runEffect`, type `workflow.code`): after a restart in the
 *   middle of the script the verifier answers by `workflows.runtime.code.on_resume`, and a finished
 *   script is never run again by a replay of the visit.
 * - The deadline is the `timeout` of the node, else `workflows.runtime.code.timeout`. A timeout
 *   ends the process tree: `code_timeout`. An exit other than 0 is `code_exit_nonzero`.
 * - The `args` are text; the value of a whole reference to an object or a list (`${nodes.x.result}`)
 *   goes as its JSON, a number or a boolean as its text.
 * - The fields of `output` come from ONE JSON object the script prints on stdout (the whole text,
 *   or its last line). A text that is not that, or a truncated one, is `code_invalid_output`.
 */

export const CODE_STEP = 'code';

/** What `code` needs from the daemon. [proposta] A port of the step, so the tests hand in a double. */
export interface CodeStepDeps {
  /** `undefined` on a platform with no launcher: the step fails with `code_unavailable`. */
  readonly launcher: ProcessLauncher | undefined;
  /** Layer 3 for the commands; `undefined` when the sandbox is off or there is none. */
  readonly confine?: CommandConfiner | undefined;
  /** The environment of a command of the tools (`tools.env_inherit` and `tools.env_allow`). */
  readonly env: () => Readonly<Record<string, string>>;
  /** The folder of the project of a scenario; rejects when there is none. */
  readonly taskFolder: (scenarioId: string) => Promise<string>;
  /** The folder of a workflow definition (`<data>/workflows/<id>`). */
  readonly workflowFolder: (workflowId: string) => string;
  /**
   * The folder of this run of a task (`<task>/runs/<n>/`, Phase 9b P8), where its artifact goes; the
   * script finds it in `OT_RUN_DIR`. `undefined` for a run that is not of a task: no variable.
   */
  readonly runFolder?: ((scenarioId: string, runId: string) => string | undefined) | undefined;
}

/** No deadline, for a command that has to take a time: the longest the clock accepts (about 24 days). */
const NO_DEADLINE_MS = 2_147_483_647;

/** What the effect keeps of a finished script. */
function resultOf(result: {
  readonly exitCode: number | null;
  readonly stdout: { readonly text: string; readonly truncated: boolean };
  readonly stderr: { readonly text: string; readonly truncated: boolean };
  readonly timedOut: boolean;
  readonly durationMs: number;
}): JsonObject {
  return {
    exit_code: result.exitCode,
    stdout: result.stdout.text,
    stderr: result.stderr.text,
    truncated: result.stdout.truncated || result.stderr.truncated,
    stdout_truncated: result.stdout.truncated,
    timed_out: result.timedOut,
    duration_ms: result.durationMs,
  };
}

/** The fields of the output a script printed: the whole text as JSON, else its last line. */
function parseOutputObject(text: string): unknown {
  const whole = text.trim();
  if (whole.length === 0) return undefined;
  try {
    return JSON.parse(whole) as unknown;
  } catch {
    const lines = whole.split(/\r?\n/).filter((line) => line.trim().length > 0);
    const last = lines.at(-1);
    if (last === undefined) return undefined;
    try {
      return JSON.parse(last) as unknown;
    } catch {
      return undefined;
    }
  }
}

function interpreterFor(
  script: string,
  interpreters: Readonly<Record<string, readonly string[]>>,
): readonly string[] | undefined {
  const name = script.split(/[\\/]/).at(-1) ?? script;
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return undefined;
  const found = interpreters[name.slice(dot).toLowerCase()];
  return found !== undefined && found.length > 0 ? found : undefined;
}

type Located =
  | { readonly kind: 'found'; readonly path: string }
  | { readonly kind: 'refused'; readonly reason: WorkflowCodeRefusal; readonly detail: string };

/** The real path of the script, which must be a file inside the real path of its folder. */
async function locateScript(folder: string, script: string): Promise<Located> {
  const problem = relativePathProblem(script);
  if (problem !== null) return { kind: 'refused', reason: 'path', detail: problem };
  let base: string;
  try {
    base = await realpath(folder);
  } catch {
    return {
      kind: 'refused',
      reason: 'missing',
      detail: 'the folder of the script does not exist',
    };
  }
  const wanted = join(base, script);
  let real: string;
  try {
    real = await realpath(wanted);
  } catch {
    return { kind: 'refused', reason: 'missing', detail: 'there is no file at the path' };
  }
  if (real !== base && !real.startsWith(base.endsWith(sep) ? base : `${base}${sep}`)) {
    return {
      kind: 'refused',
      reason: 'path',
      detail: 'the script leaves its folder through a link',
    };
  }
  try {
    if (!(await stat(real)).isFile()) {
      return { kind: 'refused', reason: 'missing', detail: 'the path is not a file' };
    }
  } catch {
    return { kind: 'refused', reason: 'missing', detail: 'there is no file at the path' };
  }
  return { kind: 'found', path: real };
}

export function createCodeStep(deps: CodeStepDeps): StepRunner {
  return {
    type: CODE_STEP,
    async run(ctx: StepContext): Promise<StepResult> {
      const { settings, store, clock } = ctx.deps;
      const script = String(ctx.params.script);
      const from = ctx.params.from === 'workflow' ? 'workflow' : 'task';
      const extraArgs = Array.isArray(ctx.params.args) ? ctx.params.args.map(argText) : [];
      const fields = (ctx.params.output ?? {}) as Readonly<Record<string, FieldType>>;

      const refuse = async (reason: WorkflowCodeRefusal, detail: string): Promise<StepResult> => {
        await store.events.append({
          ...buildDaemonEvent('workflow.code.refused', {
            runId: ctx.runId,
            node: ctx.node,
            reason,
            script: script.slice(0, 300),
            detail: detail.slice(0, 300),
          }),
          scenarioId: ctx.scenarioId,
          playId: ctx.runId,
        });
        return { kind: 'failed', reason: `code_${reason}_refused`, detail: detail.slice(0, 400) };
      };

      // What decides before anything is looked at on disk: the path as written.
      const pathProblem = relativePathProblem(script);
      if (pathProblem !== null) return await refuse('path', pathProblem);
      if (deps.launcher === undefined) {
        return await refuse('no_launcher', 'This platform has no process launcher');
      }
      const interpreter = interpreterFor(script, settings.codeInterpreters);
      if (interpreter === undefined) {
        return await refuse(
          'interpreter',
          'workflows.runtime.code.interpreters has no program for this extension',
        );
      }
      const unconfined = deps.confine === undefined;
      if (unconfined && settings.codeUnconfined === 'refuse') {
        return await refuse(
          'unconfined',
          'There is no sandbox and workflows.runtime.code.unconfined is refuse',
        );
      }

      let project: string;
      try {
        project = await deps.taskFolder(ctx.scenarioId);
      } catch {
        return { kind: 'failed', reason: 'code_project_missing' };
      }
      let folder = project;
      if (from === 'workflow') {
        const id = ctx.workflow.id;
        if (id.length === 0 || /[\\/]|^\.\.?$/.test(id) || isAbsolute(id)) {
          return await refuse('path', 'the id of the workflow is not a folder name');
        }
        folder = deps.workflowFolder(id);
      }
      const located = await locateScript(folder, script);
      if (located.kind === 'refused') return await refuse(located.reason, located.detail);

      const limit =
        typeof ctx.params.timeout === 'string'
          ? durationMs(ctx.params.timeout)
          : settings.codeTimeoutMs;
      const timeoutMs = limit ?? NO_DEADLINE_MS;
      const argv = [...interpreter, located.path, ...extraArgs];
      const baseEnv = deps.env();
      const runFolder = deps.runFolder?.(ctx.scenarioId, ctx.runId);
      const launcher = deps.launcher;
      const confine = deps.confine;

      if (unconfined) {
        await store.events.append({
          ...buildDaemonEvent('workflow.code.unconfined', {
            runId: ctx.runId,
            node: ctx.node,
            script: script.slice(0, 300),
          }),
          scenarioId: ctx.scenarioId,
          playId: ctx.runId,
        });
      }

      let outcome;
      try {
        outcome = await runEffect(store.sideEffects, {
          key: ctx.key,
          type: WORKFLOW_EFFECT_TYPES.code,
          target: script,
          params: {
            run: ctx.runId,
            node: ctx.node,
            script,
            from,
            args: toJsonValue(extraArgs),
          },
          execute: async (effectiveKey) => {
            const result = await runCommand(
              launcher,
              clock,
              {
                argv,
                cwd: project,
                env: {
                  ...baseEnv,
                  OT_IDEMPOTENCY_KEY: effectiveKey,
                  OT_RUN_ID: ctx.runId,
                  OT_NODE: ctx.node,
                  ...(runFolder === undefined ? {} : { OT_RUN_DIR: runFolder }),
                },
                timeoutMs,
                outputMaxBytes: settings.codeOutputMaxBytes,
                truncate: 'tail',
                signal: ctx.signal,
              },
              confine === undefined ? undefined : (launch) => confine(launch, project),
            );
            const kept = resultOf(result);
            if (ctx.signal.aborted)
              throw new EffectFailed('The script was stopped', { ...kept, aborted: true });
            if (result.timedOut) throw new EffectFailed('The script ran out of time', kept);
            if (result.exitCode !== 0)
              throw new EffectFailed('The script exited with an error', kept);
            return kept;
          },
          // Nobody can look at what a script did: `workflows.runtime.code.on_resume` decides.
          verify: () => Promise.resolve(verifyCode(settings.codeOnResume)),
        });
      } catch (error) {
        if (error instanceof EffectFailed) {
          if (error.result.aborted === true || ctx.signal.aborted) {
            return { kind: 'cancelled', reason: 'aborted' };
          }
          if (error.result.timed_out === true) {
            return {
              kind: 'failed',
              reason: 'code_timeout',
              detail: `The script ran longer than ${String(timeoutMs)} ms`,
            };
          }
          return {
            kind: 'failed',
            reason: 'code_exit_nonzero',
            detail: exitDetail(error.result),
          };
        }
        return {
          kind: 'failed',
          reason: 'code_unavailable',
          detail: error instanceof Error ? error.message.slice(0, 400) : 'the script did not start',
        };
      }
      if (outcome.kind === 'ambiguous') {
        return { kind: 'failed', reason: 'effect_ambiguous', detail: outcome.reason };
      }

      const result = outcome.result;
      const base: Record<string, JsonValue> = {
        exit_code: typeof result.exit_code === 'number' ? result.exit_code : 0,
        stdout: typeof result.stdout === 'string' ? result.stdout : '',
        stderr: typeof result.stderr === 'string' ? result.stderr : '',
        truncated: result.truncated === true,
      };
      if (Object.keys(fields).length > 0) {
        if (result.stdout_truncated === true) {
          return {
            kind: 'failed',
            reason: 'code_invalid_output',
            detail: 'The output of the script was cut: the fields it declares cannot be read',
          };
        }
        const parsed = parseOutputObject(base.stdout as string);
        if (parsed === undefined) {
          return {
            kind: 'failed',
            reason: 'code_invalid_output',
            detail: 'The script did not print one JSON object on stdout',
          };
        }
        const checked = checkAgentOutput(fields, parsed);
        if (!checked.ok) {
          return {
            kind: 'failed',
            reason: 'code_invalid_output',
            detail: checked.problems.join('; ').slice(0, 400),
          };
        }
        for (const [name, value] of Object.entries(checked.values)) {
          base[name] = toJsonValue(value);
        }
      }
      return { kind: 'done', output: base, effect: outcome.origin };
    },
  };
}

/**
 * An argument as text. An interpolation that is a whole reference keeps the type of what it points
 * at (`${nodes.summarize.result}` is an object), and `String` would make `[object Object]` of it:
 * an object or a list goes as its JSON, so the script can read what an earlier node produced.
 */
function argText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function exitDetail(result: JsonObject): string {
  const code = typeof result.exit_code === 'number' ? String(result.exit_code) : 'a signal';
  const stderr = typeof result.stderr === 'string' ? result.stderr.trim() : '';
  const tail = stderr.length > 0 ? `: ${stderr.slice(-200)}` : '';
  return `The script exited with ${code}${tail}`;
}
