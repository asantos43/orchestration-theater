// SPDX-License-Identifier: MPL-2.0
import type { SetupExecutor, SetupNote, SetupPlan } from '@otheater/protocol';

/** The efforts an Executor id may end its model with (`<model>-<effort>@<client>/<profile>`). */
const EFFORTS: readonly string[] = ['low', 'medium', 'high'];

/** What the review table shows about one Executor of a role. */
export interface ReviewExecutor {
  readonly id: string;
  /** The client of the account (`claude-code`), for `clients.*`. */
  readonly client: string;
  /** The account without its client (`main` of `claude-code/main`). */
  readonly account: string;
  readonly profileId: string;
  readonly model: string;
  readonly effort: string | null;
}

/** `<model>-<effort>` → the model and the effort (`null` when the name has none). */
export function splitHead(head: string): {
  readonly model: string;
  readonly effort: string | null;
} {
  const at = head.lastIndexOf('-');
  const last = head.slice(at + 1);
  if (at > 0 && EFFORTS.includes(last)) return { model: head.slice(0, at), effort: last };
  return { model: head, effort: null };
}

/** The key of `clients.*` for the client in an account id (`claude-code` has the key `claude`). */
export function clientLabelKey(client: string): string {
  return client === 'claude-code' ? 'claude' : client;
}

/**
 * The Executor of a list as the table shows it: the fields the daemon sent for the Executors the run
 * registers, and the name taken apart for the ones the file already had (`<model>-<effort>@<client>/<account>`).
 */
export function reviewExecutor(
  id: string,
  known: ReadonlyMap<string, SetupExecutor>,
): ReviewExecutor {
  const sent = known.get(id);
  const at = id.indexOf('@');
  const profileId = sent?.profileId ?? (at < 0 ? '' : id.slice(at + 1));
  const slash = profileId.indexOf('/');
  const split = splitHead(at < 0 ? id : id.slice(0, at));
  return {
    id,
    client: slash < 0 ? profileId : profileId.slice(0, slash),
    account: slash < 0 ? profileId : profileId.slice(slash + 1),
    profileId,
    model: sent?.alias ?? split.model,
    effort: sent === undefined ? split.effort : sent.effort,
  };
}

/** A model of the preset a role does not have, as the daemon says it (N447). */
export interface LeftOut {
  readonly role: string;
  readonly head: string;
  /** `no_account`: no account has it; `expand_off`: every account that has it is `preset_expand: false`. */
  readonly reason: 'no_account' | 'expand_off';
}

/** `no_account` notes that carry what the screen needs; an older daemon's note with no `reason` is a `no_account`. */
function leftOutOf(note: SetupNote): LeftOut | undefined {
  if (note.code !== 'no_account' || note.role === null || note.head === undefined) {
    return undefined;
  }
  return { role: note.role, head: note.head, reason: note.reason ?? 'no_account' };
}

export interface ReviewNotes {
  /** The models of the preset left out, in the order of the roles of the plan. */
  readonly leftOut: readonly LeftOut[];
  /** Every other note, as the daemon sent it. */
  readonly others: readonly SetupNote[];
}

export function splitNotes(plan: SetupPlan): ReviewNotes {
  const order = plan.roles.map((role) => role.role);
  const rank = (role: string): number => {
    const at = order.indexOf(role);
    return at < 0 ? order.length : at;
  };
  const leftOut: LeftOut[] = [];
  const others: SetupNote[] = [];
  for (const note of plan.notes) {
    const out = leftOutOf(note);
    if (out === undefined) others.push(note);
    else leftOut.push(out);
  }
  // A stable sort: inside a role the daemon's order (the order of the preset) stays.
  const sorted = leftOut
    .map((item, at) => ({ item, at }))
    .sort((a, b) => rank(a.item.role) - rank(b.item.role) || a.at - b.at)
    .map(({ item }) => item);
  return { leftOut: sorted, others };
}

/** The models left out, grouped by role (the first appearance of a role decides its place). */
export function groupByRole(items: readonly LeftOut[]): { role: string; items: LeftOut[] }[] {
  const groups = new Map<string, LeftOut[]>();
  for (const item of items) groups.set(item.role, [...(groups.get(item.role) ?? []), item]);
  return [...groups].map(([role, list]) => ({ role, items: list }));
}
