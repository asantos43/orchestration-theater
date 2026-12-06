// SPDX-License-Identifier: MPL-2.0
import { aliasOf } from '@otheater/client';
import type { ApiExecutor } from '@otheater/protocol';

/*
 * The model of the role editor (N448, issue #630): the list of one role as the person edits it, and
 * what the edit means for the daemon (the ids of the list and the Executors that still need to be
 * created). Pure, so the editor and its tests share it.
 */

/** One item of the list: an Executor that exists, or one the edit will create. */
export interface EditorItem {
  /** The id of the Executor. For a new one it is the id the daemon is expected to give (see {@link newItem}). */
  readonly id: string;
  readonly profileId: string;
  /** The model id as the catalog of the account lists it. */
  readonly model: string;
  readonly effort: string | null;
  /** `false`: the Executor does not exist yet; saving creates it. */
  readonly exists: boolean;
}

/** An Executor to create: an account, a model of its catalog and an effort. */
export interface ExecutorToCreate {
  readonly profileId: string;
  readonly model: string;
  readonly effort: string | null;
  /** The id the item has in the list, so the answer of the daemon can replace it. */
  readonly expectedId: string;
}

/**
 * The name of the model inside an Executor id, as the daemon makes it (`aliasOfModel` of the
 * Executor service): the part after the first `/`, lower case, `a-z0-9._-` only. [proposta] The
 * daemon's answer has the last word: the id it gives replaces this one when the Executor is created.
 */
export function aliasOfModelId(modelId: string): string {
  const slash = modelId.indexOf('/');
  const base = slash === -1 ? modelId : modelId.slice(slash + 1);
  return base
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/-+$/, '');
}

/** `<alias>-<effort>@<account>` (no effort: `<alias>@<account>`). */
export function executorIdOf(alias: string, effort: string | null, profileId: string): string {
  return `${alias}${effort === null ? '' : `-${effort}`}@${profileId}`;
}

/** The items of a role from the ids of its list; an id the Executors do not know is read from its name. */
export function itemsOf(
  ids: readonly string[],
  executors: readonly ApiExecutor[],
): readonly EditorItem[] {
  const known = new Map(executors.map((executor) => [executor.id, executor]));
  return ids.map((id) => {
    const executor = known.get(id);
    if (executor !== undefined) {
      return {
        id,
        profileId: executor.profileId,
        model: executor.model,
        effort: executor.effort,
        exists: true,
      };
    }
    const at = id.lastIndexOf('@');
    const head = at <= 0 ? id : id.slice(0, at);
    const effort = ['low', 'medium', 'high'].find((candidate) => head.endsWith(`-${candidate}`));
    return {
      id,
      profileId: at <= 0 ? '' : id.slice(at + 1),
      model: aliasOf(id, effort ?? null),
      effort: effort ?? null,
      exists: true,
    };
  });
}

/** The Executor that already runs `model` at `effort` on the account, if any. */
export function existingFor(
  executors: readonly ApiExecutor[],
  profileId: string,
  model: string,
  effort: string | null,
): ApiExecutor | undefined {
  return executors.find(
    (executor) =>
      executor.profileId === profileId && executor.model === model && executor.effort === effort,
  );
}

/** The item for a model of an account at an effort: the Executor that exists, or a new one. */
export function newItem(
  executors: readonly ApiExecutor[],
  profileId: string,
  model: string,
  effort: string | null,
): EditorItem {
  const found = existingFor(executors, profileId, model, effort);
  if (found !== undefined) return { id: found.id, profileId, model, effort, exists: true };
  return {
    id: executorIdOf(aliasOfModelId(model), effort, profileId),
    profileId,
    model,
    effort,
    exists: false,
  };
}

/** The list with `additions` put at the end (or the start); an item the list already holds is not repeated. */
export function withAdded(
  items: readonly EditorItem[],
  additions: readonly EditorItem[],
  at: 'end' | 'start',
): readonly EditorItem[] {
  const held = new Set(items.map((item) => item.id));
  const fresh: EditorItem[] = [];
  for (const item of additions) {
    if (held.has(item.id)) continue;
    held.add(item.id);
    fresh.push(item);
  }
  return at === 'start' ? [...fresh, ...items] : [...items, ...fresh];
}

/**
 * The list with the effort of the item at `index` changed. `undefined` when nothing changes or the
 * list already holds the Executor at the new effort (a repeat would be refused).
 */
export function withEffort(
  items: readonly EditorItem[],
  executors: readonly ApiExecutor[],
  index: number,
  effort: string,
): readonly EditorItem[] | undefined {
  const item = items[index];
  if (item === undefined || item.effort === effort) return undefined;
  const next = newItem(executors, item.profileId, item.model, effort);
  if (items.some((other, at) => at !== index && other.id === next.id)) return undefined;
  // A new Executor keeps the name the item had when it is the same model.
  const same = !next.exists ? newItemKeepingAlias(item, effort) : next;
  return items.map((other, at) => (at === index ? same : other));
}

function newItemKeepingAlias(item: EditorItem, effort: string): EditorItem {
  const alias = aliasOf(item.id, item.effort);
  return {
    id: executorIdOf(alias, effort, item.profileId),
    profileId: item.profileId,
    model: item.model,
    effort,
    exists: false,
  };
}

export function withoutAt(items: readonly EditorItem[], index: number): readonly EditorItem[] {
  return items.filter((_, at) => at !== index);
}

/** The list with the item at `index` moved by `delta`; `undefined` when it would leave the list. */
export function withMoved(
  items: readonly EditorItem[],
  index: number,
  delta: -1 | 1,
): readonly EditorItem[] | undefined {
  const target = index + delta;
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) return undefined;
  const next = [...items];
  const [item] = next.splice(index, 1);
  if (item === undefined) return undefined;
  next.splice(target, 0, item);
  return next;
}

/** What the edit means: the ids of the list in order, and the Executors that do not exist yet (once each). */
export function resolved(items: readonly EditorItem[]): {
  readonly ids: readonly string[];
  readonly toCreate: readonly ExecutorToCreate[];
} {
  const seen = new Set<string>();
  const toCreate: ExecutorToCreate[] = [];
  for (const item of items) {
    if (item.exists || seen.has(item.id)) continue;
    seen.add(item.id);
    toCreate.push({
      profileId: item.profileId,
      model: item.model,
      effort: item.effort,
      expectedId: item.id,
    });
  }
  return { ids: items.map((item) => item.id), toCreate };
}

/** The ids of the items, to compare with the list the daemon holds. */
export function sameIds(items: readonly EditorItem[], ids: readonly string[]): boolean {
  return items.length === ids.length && items.every((item, at) => item.id === ids[at]);
}
