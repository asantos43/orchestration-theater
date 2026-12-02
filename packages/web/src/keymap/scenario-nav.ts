// SPDX-License-Identifier: MPL-2.0
import type { ApiScenario } from '@otheater/protocol';

/*
 * The choices of the scenario keys that need no DOM (P10 of docs/32): which scenario `next`,
 * `prev` and `go1`..`go9` reach, which one takes the place of an archived one, and which archived
 * one `reopen` brings back. All of them [proposta].
 */

/** The scenario `step` places from `current` in the side bar's order, going round; the first one when none is selected. */
export function stepScenario(
  ids: readonly string[],
  current: string | undefined,
  step: 1 | -1,
): string | undefined {
  if (ids.length === 0) return undefined;
  const at = current === undefined ? -1 : ids.indexOf(current);
  if (at < 0) return step === 1 ? ids[0] : ids[ids.length - 1];
  return ids[(at + step + ids.length) % ids.length];
}

/** The scenario at the place `n` of the side bar (`go1` is 1), or `undefined` past the end. */
export function scenarioAt(ids: readonly string[], n: number): string | undefined {
  return n >= 1 ? ids[n - 1] : undefined;
}

/** What takes the place of a scenario that leaves the list: the one after it, else the one before it. */
export function neighbourOf(ids: readonly string[], id: string): string | undefined {
  const at = ids.indexOf(id);
  if (at < 0) return undefined;
  return ids[at + 1] ?? ids[at - 1];
}

/** The archived scenario `reopen` brings back: the one archived last (the greatest `updatedAt`). */
export function lastArchived(
  scenarios: Readonly<Record<string, ApiScenario>>,
): ApiScenario | undefined {
  let found: ApiScenario | undefined;
  for (const scenario of Object.values(scenarios)) {
    if (scenario.state !== 'archived') continue;
    if (found === undefined || scenario.updatedAt > found.updatedAt) found = scenario;
  }
  return found;
}

/** The number a `go<N>` entry stands for (`scenarios.go3` is 3), or `undefined` for any other id. */
export function goNumber(actionId: string): number | undefined {
  const match = /^scenarios\.go([1-9])$/.exec(actionId);
  return match?.[1] === undefined ? undefined : Number(match[1]);
}
