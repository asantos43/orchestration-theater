// SPDX-License-Identifier: MPL-2.0
import {
  WORKFLOW_LEGACY_SNAPSHOT_MODES,
  WORKFLOW_SIMULATE_APPROVALS,
  WORKFLOW_SIMULATE_MODES,
  type WorkflowLegacySnapshotMode,
  type WorkflowSimulateApprovals,
  type WorkflowSimulateMode,
} from '@otheater/protocol';
import {
  WORKFLOW_BUDGET_PERIODS,
  WORKFLOW_ON_BUSY,
  type WorkflowBudgetPeriod,
  type WorkflowOnBusy,
} from '@otheater/core';

/**
 * The keys `workflows.default`, `workflows.allowed`, `workflows.budget.*` and
 * `workflows.binding.*` (docs/24 section 7 and 12, N296; plan of Phase 11b, P5). The first five are
 * the ones of the plan; `budget.period` is [proposta] (the plan fixes "budget per period" but not
 * the length of the period, so it is a key with three modes).
 *
 * - `default`: the workflow a play is born in when nobody chose one (`play`, or the id of a
 *   definition of the library).
 * - `allowed`: `all_installed` (default) lets any definition of the library be chosen; a list of ids
 *   limits the choice to those.
 * - `budget.on_exhausted`: what a binding does when the budget of the period is used up. `pause`
 *   (default) pauses it, and it resumes in the next period; `stop` ends it.
 * - `budget.period`: the length of the period of a new binding: `day` (default), `week` or
 *   `month` (24 h, 7 d and 30 d from the creation of the binding).
 * - `binding.concurrency`: how many runs of one binding may be live at once (default 1).
 * - `binding.on_busy`: what a trigger does when the binding is at its concurrency: `queue`
 *   (default), `skip` or `replace`.
 * - `legacy_snapshot` (P3, D2/N311, [proposta] the modes): what the daemon does, at start-up, with a
 *   play saved by version 1 of the hand-written machine. There is no migration of 1.x. `reject`
 *   (default) leaves the record as it is, writes `workflow.snapshot_rejected` and warns in the
 *   chat; `cancel` cancels the play, records it and writes the same event.
 * - `running_on_change` (P4, N295; the keys are the plan's, the name of the second mode is
 *   [proposta]): what happens to a run that is open when a new version of its workflow is
 *   activated. `pin` (default) leaves it in the version it was born in until it ends;
 *   `migrate_at_safe_point` asks its migration to the new version, which happens only at a safe
 *   point and only when the new definition maps the node the run is in (`migrate.ts`). A migration
 *   the Producer asks for by name is allowed in both modes.
 */
export const WORKFLOW_BUDGET_ON_EXHAUSTED_MODES = ['pause', 'stop'] as const;
export type WorkflowBudgetOnExhausted = (typeof WORKFLOW_BUDGET_ON_EXHAUSTED_MODES)[number];

export const WORKFLOW_RUNNING_ON_CHANGE_MODES = ['pin', 'migrate_at_safe_point'] as const;
export type WorkflowRunningOnChange = (typeof WORKFLOW_RUNNING_ON_CHANGE_MODES)[number];

/**
 * `workflows.builtin.on_change` (P10e, owner's decision of 2026-11-28; [proposta] the key and the
 * modes): what the start-up does when a ready workflow (`source: builtin`: the three of docs/27 and
 * the `play`) already saved under the same `id@version` has another content than the one this build
 * brings. `replace` (default) puts the new content in that version, keeping its state (active or
 * inactive), unless a live run was born in it; `keep` leaves the saved one as it is. Either way, a
 * version that is not replaced is told (log and `daemon.notice`, kind `builtin_workflow_not_replaced`).
 * A `user` or `package` version is never replaced, whatever the mode.
 */
export const WORKFLOW_BUILTIN_ON_CHANGE_MODES = ['replace', 'keep'] as const;
export type WorkflowBuiltinOnChange = (typeof WORKFLOW_BUILTIN_ON_CHANGE_MODES)[number];

/**
 * `workflows.play.engine` (Phase 12, P20, N338; [proposta] the key, the modes and the default): which
 * engine stands for the `play`. `play_runner` (default) is the machine of `pipeline/` alone, as it
 * has always run. `workflow_runtime` keeps the `PlayRunner` as the one that drives the play (it is
 * the only writer of the real state) and starts, for each new play, a run of the generic engine (the
 * "conductor", workflow `play-conductor`, the definition of the active `play`) that follows it node
 * by node through the step runners of the play (`steps/play/conductor.ts`). That is what lets the
 * run migrate between versions of the `play` for real (`running_on_change`). A conductor that
 * cannot follow its play stops and writes `workflow.play.conductor_lost`; the play is never touched.
 * Read when the daemon starts (the step runners are registered then); a change needs a restart.
 */
export const WORKFLOW_PLAY_ENGINES = ['play_runner', 'workflow_runtime'] as const;
export type WorkflowPlayEngine = (typeof WORKFLOW_PLAY_ENGINES)[number];

/**
 * `workflows.simulate.on_limit` (P10b, [proposta]): what `ot flow simulate` does when the walk
 * reaches `workflows.simulate.max_steps`. `truncate` (default) ends it there and says so; `fail`
 * makes it an error.
 */
export const WORKFLOW_SIMULATE_ON_LIMIT = ['truncate', 'fail'] as const;
export type WorkflowSimulateOnLimit = (typeof WORKFLOW_SIMULATE_ON_LIMIT)[number];

/**
 * `workflows.simulate.mode` and `workflows.simulate.approvals` (P10f-c, [proposta] the keys and the
 * modes): see the schemas in the protocol. `dry` (default) is the walk of P10b; `fake_agent` runs the
 * definition through the engine in a throwaway environment. `approvals` is the answer to the
 * questions to the Producer in `fake_agent`: `approve_all` (default) or `deny_all`.
 */
export { WORKFLOW_SIMULATE_MODES, WORKFLOW_SIMULATE_APPROVALS };
export type { WorkflowSimulateMode, WorkflowSimulateApprovals };

/** The value of `workflows.allowed` that lets every installed definition be chosen. */
export const WORKFLOWS_ALL_INSTALLED = 'all_installed';

export { WORKFLOW_BUDGET_PERIODS, WORKFLOW_ON_BUSY, WORKFLOW_LEGACY_SNAPSHOT_MODES };
export type { WorkflowLegacySnapshotMode };

/** `workflows` as the library and the bindings read it. */
export interface WorkflowsSettings {
  readonly default: string;
  readonly allowed: typeof WORKFLOWS_ALL_INSTALLED | readonly string[];
  readonly budget: {
    readonly on_exhausted: WorkflowBudgetOnExhausted;
    readonly period: WorkflowBudgetPeriod;
  };
  readonly binding: {
    readonly concurrency: number;
    readonly on_busy: WorkflowOnBusy;
  };
  /** P3: what becomes of a play saved by the hand-written machine (1.x). */
  readonly legacy_snapshot: WorkflowLegacySnapshotMode;
  /** P4 (N295): what becomes of an open run when a new version is activated. */
  readonly running_on_change: WorkflowRunningOnChange;
  /** P20 (N338): which engine stands for the `play`. */
  readonly play: {
    readonly engine: WorkflowPlayEngine;
  };
  /** P10e: what the start-up does with a ready workflow whose content changed in this build. */
  readonly builtin: {
    readonly on_change: WorkflowBuiltinOnChange;
  };
  /** P10b: the walk of `ot flow simulate`. */
  readonly simulate: {
    readonly max_steps: number;
    readonly on_limit: WorkflowSimulateOnLimit;
    /** P10f-c: `dry` walks the edges; `fake_agent` runs the definition in a throwaway environment. */
    readonly mode: WorkflowSimulateMode;
    /** P10f-c: how `fake_agent` answers the questions to the Producer. */
    readonly approvals: WorkflowSimulateApprovals;
  };
}

/** The defaults of `workflows`, for a service built without a configuration. */
export const DEFAULT_WORKFLOWS_SETTINGS: WorkflowsSettings = {
  default: 'play',
  allowed: WORKFLOWS_ALL_INSTALLED,
  budget: { on_exhausted: 'pause', period: 'day' },
  binding: { concurrency: 1, on_busy: 'queue' },
  legacy_snapshot: 'reject',
  running_on_change: 'pin',
  play: { engine: 'play_runner' },
  builtin: { on_change: 'replace' },
  simulate: { max_steps: 200, on_limit: 'truncate', mode: 'dry', approvals: 'approve_all' },
};
