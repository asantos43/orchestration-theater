// SPDX-License-Identifier: MPL-2.0
import type { ApiRoles, ConfigEditBody } from '@otheater/protocol';
import { LIMIT_KEYS, durationText, limitEdit, parseLimit, reorderEdit, ruleEdit } from './model.js';
import type { LimitKey } from './model.js';

/**
 * The drafts of a graphical Settings page (P9 of docs/32): what a person changed on the page and
 * has not saved yet, as the one configuration edit the Save button sends. [proposta] The web keeps
 * the changes of Roles and Limits as a draft and writes them together, so a bad value stops the
 * whole Save before anything is written (the TUI writes each key at once). Pure: nothing here
 * draws or calls the daemon.
 */

/** One edit that does what all of `edits` do, in order; `undefined` when none changes anything. */
export function mergeEdits(edits: readonly ConfigEditBody[]): ConfigEditBody | undefined {
  const set = edits.flatMap((edit) => edit.set ?? []);
  const remove = edits.flatMap((edit) => edit.remove ?? []);
  if (set.length + remove.length === 0) return undefined;
  return { ...(set.length > 0 ? { set } : {}), ...(remove.length > 0 ? { remove } : {}) };
}

/** What a person changed in one role: the whole new list and/or the rule when the list runs out. */
export interface RoleDraft {
  readonly executors?: readonly string[];
  readonly rule?: 'next' | 'wait';
}

/** The drafts of the roles, by role id. */
export type RolesDraft = Readonly<Record<string, RoleDraft>>;

/** The ids of the Executors of a role, in the order of its list now. */
export function roleExecutorIds(roles: ApiRoles, role: string): readonly string[] {
  return roles.roles.find((item) => item.role === role)?.executors.map((item) => item.id) ?? [];
}

/**
 * The list after `id` was dragged next to `target`: before it, or after it when `after` is set.
 * `undefined` when the drop changes nothing (onto itself, onto the place it already holds, or an
 * id the list does not have). [proposta] The drag of the web uses it; the keys use `moved`.
 */
export function dropped(
  ids: readonly string[],
  id: string,
  target: string,
  after: boolean,
): string[] | undefined {
  const from = ids.indexOf(id);
  if (from < 0 || !ids.includes(target) || id === target) return undefined;
  const rest = ids.filter((item) => item !== id);
  const at = rest.indexOf(target) + (after ? 1 : 0);
  const next = [...rest.slice(0, at), id, ...rest.slice(at)];
  return next.every((item, index) => item === ids[index]) ? undefined : next;
}

/** The edits of the roles whose draft differs from what the daemon holds; the rest write nothing. */
export function rolesDraftEdits(roles: ApiRoles, draft: RolesDraft): ConfigEditBody[] {
  const edits: ConfigEditBody[] = [];
  for (const role of roles.roles) {
    const changed = draft[role.role];
    if (changed === undefined) continue;
    const ids = role.executors.map((item) => item.id);
    if (
      changed.executors !== undefined &&
      (changed.executors.length !== ids.length ||
        changed.executors.some((id, index) => id !== ids[index]))
    ) {
      edits.push(reorderEdit(role.role, changed.executors));
    }
    if (changed.rule !== undefined && changed.rule !== role.whenExhausted) {
      edits.push(ruleEdit(role.role, changed.rule));
    }
  }
  return edits;
}

/** What a limit shows in its field: a duration as `15m`, a number or a choice as it is, `` when unset. */
export function limitFieldText(spec: LimitKey, value: unknown): string {
  if (value === undefined || value === null) return '';
  if (spec.kind === 'duration' && typeof value === 'number') return durationText(value);
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return '';
}

export interface LimitsDraftResult {
  /** The edit to write; `undefined` when nothing changed or a field is wrong. */
  readonly edit: ConfigEditBody | undefined;
  /** The keys whose typed text is not a value of its kind (`demand_timeout` asks `15m`, say). */
  readonly invalid: readonly string[];
}

/**
 * The edit of the limits a person typed. `draft` holds the text of the fields they touched, by
 * key; `limits` is the `limits` object of the effective configuration. A field with the same text
 * as the daemon's value writes nothing; a text that is not a value of its kind is listed in
 * `invalid`, and then nothing is written at all.
 */
export function limitsDraftEdit(
  limits: Readonly<Record<string, unknown>>,
  draft: Readonly<Record<string, string>>,
): LimitsDraftResult {
  const edits: ConfigEditBody[] = [];
  const invalid: string[] = [];
  for (const spec of LIMIT_KEYS) {
    const text = draft[spec.key];
    if (text === undefined) continue;
    if (text.trim() === limitFieldText(spec, limits[spec.key])) continue;
    const value = parseLimit(spec, text);
    if (value === undefined) invalid.push(spec.key);
    else edits.push(limitEdit(spec.key, value));
  }
  if (invalid.length > 0) return { edit: undefined, invalid };
  return { edit: mergeEdits(edits), invalid };
}
