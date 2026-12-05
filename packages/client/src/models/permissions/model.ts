// SPDX-License-Identifier: MPL-2.0
import type { ApiPendingPermission } from '@otheater/protocol';
import { ApiRequestError } from '../../errors.js';
import { dropPermission, selectScenarioPermissions } from '../../stores/permissions.js';
import type { DaemonStores } from '../../stores/sync.js';
import { safeText } from '../tabs/plugins/model.js';

/**
 * The card of a permission that waits for the Producer (Phase 12, P15, parte 2), with no screen in
 * it: the TUI and the web draw the same model. [proposta] The questions come from the store
 * `permissions` (the events `permission.*` plus the read of the scenario); this file says which of
 * them still count (the deadline), how much time is left, what the card shows about each one, and
 * what answering does.
 *
 * What the card leaves out on purpose: the answer "for the session" and "always in this domain" of
 * the mockup. The API of P15 has two answers, allow once and reject (`PERMISSION_PRODUCER_ANSWERS`),
 * so the card has two. The line of the tool call (`title`) is text of the model and may carry a
 * secret, so the card carries it already cleaned of control characters (`safeText`).
 */

/** What the Producer picks on a card. */
export const PERMISSION_CHOICES = ['approve', 'deny'] as const;
export type PermissionChoice = (typeof PERMISSION_CHOICES)[number];

/** The answer of the API each choice sends. */
export const PERMISSION_CHOICE_ANSWER = {
  approve: 'allow',
  deny: 'reject',
} as const satisfies Record<PermissionChoice, 'allow' | 'reject'>;

/** How many paths a card lists; the rest is a count. */
export const PERMISSION_CARD_MAX_PATHS = 3;

/** The moment of an ISO 8601 text, or `undefined` when it is not a date. */
function momentOf(text: string | null): number | undefined {
  if (text === null) return undefined;
  const at = Date.parse(text);
  return Number.isNaN(at) ? undefined : at;
}

/**
 * Milliseconds until the deadline (never below 0), or `null` when the question has none
 * (`permissions.deadline: off`) or its deadline is not a date.
 */
export function permissionRemainingMs(
  item: Pick<ApiPendingPermission, 'deadlineAt'>,
  nowMs: number,
): number | null {
  const at = momentOf(item.deadlineAt);
  return at === undefined ? null : Math.max(0, at - nowMs);
}

/** The whole wait the deadline gave (request to deadline), or `null` with no deadline. */
export function permissionTotalMs(
  item: Pick<ApiPendingPermission, 'deadlineAt' | 'requestedAt'>,
): number | null {
  const end = momentOf(item.deadlineAt);
  const start = momentOf(item.requestedAt);
  return end === undefined || start === undefined ? null : Math.max(0, end - start);
}

/**
 * Whether the card still counts: no deadline, or the deadline is ahead. The daemon refuses the
 * request itself at the deadline and says it (`permission.expired`); a screen does not wait for the
 * event to take the card away, so a clock a little ahead of the daemon never shows a dead card.
 */
export function isPermissionLive(
  item: Pick<ApiPendingPermission, 'deadlineAt'>,
  nowMs: number,
): boolean {
  const remaining = permissionRemainingMs(item, nowMs);
  return remaining === null || remaining > 0;
}

/** The questions that still count, in the order given (oldest first). */
export function livePermissions<Item extends Pick<ApiPendingPermission, 'deadlineAt'>>(
  items: readonly Item[],
  nowMs: number,
): Item[] {
  return items.filter((item) => isPermissionLive(item, nowMs));
}

/** What a card shows about one question. */
export interface PermissionCardView {
  readonly id: string;
  readonly scenarioId: string;
  readonly source: ApiPendingPermission['source'];
  /** What is asked, short: the ACP kind of the call, or the tool when it has none. */
  readonly kind: string;
  /** The demand (`D3`) the Actor works for; `undefined` for a direct session or when unknown. */
  readonly demandId: string | undefined;
  /** The line of the tool call, as the client wrote it; `''` until the read of the scenario brings it. */
  readonly title: string;
  readonly tool: string;
  /** At most {@link PERMISSION_CARD_MAX_PATHS} paths. */
  readonly paths: readonly string[];
  /** Paths the card does not list (`pathCount` minus the ones it shows). */
  readonly morePaths: number;
  readonly host: string | undefined;
  /** The place in the queue, from 1. */
  readonly position: number;
  readonly total: number;
  /** Time left; `null` with no deadline. */
  readonly remainingMs: number | null;
  /** The whole wait; `null` with no deadline. */
  readonly totalMs: number | null;
}

/** The card of `items[index]`, in a queue of `items.length`, at `nowMs`. */
export function permissionCardView(
  items: readonly ApiPendingPermission[],
  index: number,
  nowMs: number,
): PermissionCardView | undefined {
  const item = items[index];
  if (item === undefined) return undefined;
  const paths = item.paths.slice(0, PERMISSION_CARD_MAX_PATHS).map(safeText);
  return {
    id: item.id,
    scenarioId: item.scenarioId,
    source: item.source,
    kind: safeText(item.kind ?? item.tool),
    demandId: item.demandId,
    title: safeText(item.title),
    tool: safeText(item.tool),
    paths,
    morePaths: Math.max(0, item.pathCount - paths.length),
    host: item.host === undefined ? undefined : safeText(item.host),
    position: index + 1,
    total: items.length,
    remainingMs: permissionRemainingMs(item, nowMs),
    totalMs: permissionTotalMs(item),
  };
}

/** The live questions of a scenario as cards, oldest first. */
export function permissionCards(
  items: readonly ApiPendingPermission[],
  nowMs: number,
): PermissionCardView[] {
  const live = livePermissions(items, nowMs);
  return live.flatMap((_, index) => {
    const view = permissionCardView(live, index, nowMs);
    return view === undefined ? [] : [view];
  });
}

/** `04:12` for 252 seconds; `1:02:03` past the hour. */
export function deadlineText(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pair = (value: number): string => String(value).padStart(2, '0');
  return hours > 0
    ? `${String(hours)}:${pair(minutes)}:${pair(seconds)}`
    : `${pair(minutes)}:${pair(seconds)}`;
}

/** The share of the wait that is left, from 0 to 1; `0` for a deadline that gave no time. */
export function deadlineShare(remainingMs: number, totalMs: number): number {
  return totalMs <= 0 ? 0 : Math.max(0, Math.min(1, remainingMs / totalMs));
}

/** What an answer came to. */
export type PermissionOutcome =
  | { readonly kind: 'answered'; readonly verdict: 'granted' | 'denied'; readonly waitedMs: number }
  /** Nobody waits any more (another client answered, the deadline came or the session ended). */
  | { readonly kind: 'gone' }
  | { readonly kind: 'failed'; readonly error: Error };

/**
 * Sends the answer of the Producer and takes the card away at once. A `not_found` is not a failure:
 * the question was answered by someone else or ended, and the card goes away all the same. Another
 * failure leaves the card, so the Producer may try again.
 */
export async function answerPermissionCard(
  stores: Pick<DaemonStores, 'client' | 'permissions'>,
  requestId: string,
  choice: PermissionChoice,
): Promise<PermissionOutcome> {
  try {
    const result = await stores.client.answerPermission(
      requestId,
      PERMISSION_CHOICE_ANSWER[choice],
    );
    stores.permissions.setState((state) => dropPermission(state, requestId), true);
    return { kind: 'answered', verdict: result.verdict, waitedMs: result.waitedMs };
  } catch (error) {
    if (error instanceof ApiRequestError && error.code === 'not_found') {
      stores.permissions.setState((state) => dropPermission(state, requestId), true);
      return { kind: 'gone' };
    }
    return { kind: 'failed', error: error instanceof Error ? error : new Error(String(error)) };
  }
}

/** The questions of a scenario that wait, read from the store state (the hook of a screen calls it). */
export function scenarioPermissionCards(
  state: Parameters<typeof selectScenarioPermissions>[0],
  scenarioId: string | undefined,
  nowMs: number,
): PermissionCardView[] {
  return permissionCards(selectScenarioPermissions(state, scenarioId), nowMs);
}
