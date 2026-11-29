// SPDX-License-Identifier: MPL-2.0

/**
 * [proposta] The keys of the blackboard of a play (architecture 5.4 and section 7: plan, script,
 * contracts and decisions). The plan and the script are one key each; a contract is the key
 * `contract/<id>`. A decision is not a blackboard key: it lives in the `decisions` registry and
 * `read_decision` reads it from there.
 */
export const PLAN_KEY = 'plan';
export const SCRIPT_KEY = 'script';
export const CONTRACT_KEY_PREFIX = 'contract/';

/** The blackboard key of the contract `id`. */
export function contractKey(id: string): string {
  return `${CONTRACT_KEY_PREFIX}${id}`;
}

/**
 * [proposta] The notes board of a play (N308, option 1; plan of Phase 11b, P13): the notes of the
 * Actor of a demand are the versions of the key `notes/<demand>`, one version per note, with the
 * attempt as the author. The board is data for the other Actors, never an order: the contract of
 * the demand stays the interface.
 */
export const NOTES_KEY_PREFIX = 'notes/';

/** The blackboard key of the notes of the demand `demandId`. */
export function notesKey(demandId: string): string {
  return `${NOTES_KEY_PREFIX}${demandId}`;
}

/**
 * [proposta] The messages of the Director's supervision to the Actors of a demand (N309, D8; plan
 * of Phase 11b, P14): each message is a version of `supervision/<demand>`, written when it is
 * queued and again when its state changes (`delivered`, `dropped`), so a pending message survives
 * a restart of the daemon (architecture 5.16). The latest version of each `noticeId` is its state.
 */
export const SUPERVISION_KEY_PREFIX = 'supervision/';

/** The blackboard key of the supervision messages of the demand `demandId`. */
export function supervisionKey(demandId: string): string {
  return `${SUPERVISION_KEY_PREFIX}${demandId}`;
}

/**
 * [proposta] The questions an Actor asked the Director with `ask_director` (N308, option 2; plan
 * of Phase 11b, P15): each question is one version of `questions/<demand>`, written with the
 * attempt as the author, so the count of versions is what `collab.ask_director.max_per_demand`
 * limits (over all the attempts of the demand, and over a restart of the daemon).
 */
export const QUESTIONS_KEY_PREFIX = 'questions/';

/** The blackboard key of the questions of the demand `demandId`. */
export function questionsKey(demandId: string): string {
  return `${QUESTIONS_KEY_PREFIX}${demandId}`;
}

/**
 * [proposta] Where a play came from (Phase 11b, P10d): the key `origin` holds `{ issue: <number> }`
 * when a workflow (`github-issues`, through `run_play`) opened the play to resolve an issue. The
 * delivery reads it to end the text of the PR with `Fixes #<number>` (docs/24, section 11). It is
 * written by the daemon, never by a model, and read as data: a value that is not that shape is
 * ignored.
 */
export const ORIGIN_KEY = 'origin';

/** The issue number of a value of the key `origin`, or `undefined` for anything else. */
export function originIssue(value: unknown): number | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const issue = (value as { issue?: unknown }).issue;
  return typeof issue === 'number' && Number.isSafeInteger(issue) && issue > 0 ? issue : undefined;
}

/**
 * [proposta] How a play delivers (Phase 11b, P10f-b): the key `delivery` holds what the workflow
 * that opened the play asked, written by the daemon before the play starts.
 * - `hold: true`: the play finishes its work and stops before the push (`DONE`, with the key
 *   `held`); a later `push_play` node pushes it after the approval of the Producer.
 * - `base`: the branch the play works on top of, instead of the base branch of the project (the
 *   branch of a pull request, for `ci-fix`), and the commit it must be at (`sha`), so a branch
 *   that is behind its pull request never gets a fix made for another code.
 * A value that is not that shape is ignored (the play delivers as always).
 */
export const DELIVERY_KEY = 'delivery';

export interface DeliverySettings {
  readonly hold: boolean;
  readonly base?: { readonly branch: string; readonly sha: string };
}

/** The settings of a value of the key `delivery`; `undefined` for anything else. */
export function deliverySettings(value: unknown): DeliverySettings | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { hold, base } = value as { hold?: unknown; base?: unknown };
  if (typeof hold !== 'boolean') return undefined;
  if (base === undefined) return { hold };
  if (typeof base !== 'object' || base === null) return undefined;
  const { branch, sha } = base as { branch?: unknown; sha?: unknown };
  return typeof branch === 'string' && branch !== '' && typeof sha === 'string' && sha !== ''
    ? { hold, base: { branch, sha } }
    : undefined;
}

/**
 * [proposta] How a play delivers through a plugin (Phase 11c, P9, D4): the key `applied_change`
 * holds the declaration of the scenario for the delivery mode `applied_change`: the plugin, the
 * tool that applies the work, the tool that undoes it (when the plugin has one), what it acts on
 * (`target`) and the arguments of the call. Written by the daemon, read as data; a value that is
 * not that shape is ignored. The arguments are kept WITHOUT secrets: a secret goes in the
 * environment of the plugin server (the manifest's `secrets`), never in an argument.
 */
export const APPLIED_CHANGE_KEY = 'applied_change';

export interface AppliedChangeDeclaration {
  readonly plugin: string;
  /** The tool that applies the work: the public name is `<plugin>__<applyTool>`. */
  readonly applyTool: string;
  readonly undoTool?: string;
  /** What the change acts on (a site, a table, a document...); the key of `first_per_target`. */
  readonly target: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** The declaration in a value of the key `applied_change`; `undefined` for anything else. */
export function appliedChangeDeclaration(value: unknown): AppliedChangeDeclaration | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const { plugin, applyTool, undoTool, target, args } = value as Record<string, unknown>;
  const text = (item: unknown): item is string => typeof item === 'string' && item !== '';
  if (!text(plugin) || !text(applyTool) || !text(target)) return undefined;
  if (undoTool !== undefined && !text(undoTool)) return undefined;
  if (args !== undefined && (typeof args !== 'object' || args === null || Array.isArray(args))) {
    return undefined;
  }
  return {
    plugin,
    applyTool,
    ...(undoTool === undefined ? {} : { undoTool }),
    target,
    args: (args ?? {}) as Readonly<Record<string, unknown>>,
  };
}

/**
 * [proposta] What a held play left (P10f-b): the key `held` holds where the work is and what the
 * delivery needs to run later with the same text it would have had (`demandIds`, `partial`,
 * `criticWaived`, `criticSkippedBy` are the fields of the `deliver` effect of the machine).
 * Written once, by the daemon, when the play stops before the push.
 */
export const HELD_KEY = 'held';

export interface HeldDelivery {
  /** The integration branch (local) and the commit it had. */
  readonly branch: string;
  readonly head: string;
  /** The branch the work is for. */
  readonly base: string;
  /** For a play on the branch of a pull request: the commit of that branch the work started from. */
  readonly baseSha?: string;
  readonly demandIds: readonly string[];
  readonly partial: boolean;
  readonly criticWaived: boolean;
  readonly criticSkippedBy?: string;
  /** A short text of what changed (`git diff --stat` of the branch against its base). */
  readonly changes: string;
}

/** The held delivery of a value of the key `held`; `undefined` for anything else. */
export function heldDelivery(value: unknown): HeldDelivery | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  const text = (field: string): string | undefined => {
    const found = v[field];
    return typeof found === 'string' && found !== '' ? found : undefined;
  };
  const branch = text('branch');
  const head = text('head');
  const base = text('base');
  const demandIds = v.demandIds;
  if (
    branch === undefined ||
    head === undefined ||
    base === undefined ||
    !Array.isArray(demandIds) ||
    !demandIds.every((id) => typeof id === 'string') ||
    typeof v.partial !== 'boolean' ||
    typeof v.criticWaived !== 'boolean' ||
    typeof v.changes !== 'string'
  ) {
    return undefined;
  }
  const baseSha = text('baseSha');
  const criticSkippedBy = text('criticSkippedBy');
  return {
    branch,
    head,
    base,
    ...(baseSha === undefined ? {} : { baseSha }),
    demandIds: demandIds,
    partial: v.partial,
    criticWaived: v.criticWaived,
    ...(criticSkippedBy === undefined ? {} : { criticSkippedBy }),
    changes: v.changes,
  };
}
