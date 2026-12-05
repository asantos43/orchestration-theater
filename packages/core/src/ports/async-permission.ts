// SPDX-License-Identifier: MPL-2.0

/**
 * Port of the asynchronous permission approval (Phase 12, P15, D6, N390; architecture 5.8, layer 2).
 *
 * ACP's `session/request_permission` is a request that waits for its answer, so a session that asks
 * the Producer simply stays paused until the answer or the deadline comes. The port is what the base
 * of the `ClientAdapter` talks to: it gives a question (a request that layer 2 would reject only
 * because no rule releases it) and gets a verdict back. It decides nothing about N99: those requests
 * never reach it. [proposta]
 */

/** Version of the port, the one the adapters and the daemon read. [proposta] */
export const ASYNC_PERMISSION_PORT_VERSION = '0.1.0';

/** How a question ended: the Producer released it, refused it, the deadline came, or the session ended. */
export const PERMISSION_VERDICTS = ['granted', 'denied', 'expired', 'cancelled'] as const;
export type PermissionVerdict = (typeof PERMISSION_VERDICTS)[number];

/** Who or what closed the question. */
export type PermissionSettledBy = 'producer' | 'deadline' | 'session_ended';

/** Where the session that asked runs. */
export type PermissionSource = 'attempt' | 'direct';

/** Who the question belongs to, the same correlation the events carry. */
export interface PermissionCorrelation {
  readonly playId?: string;
  readonly demandId?: string;
  readonly attemptId?: string;
}

/** One question to the Producer. */
export interface PermissionAsk {
  readonly scenarioId: string;
  readonly source: PermissionSource;
  readonly sessionId: string;
  readonly correlation: PermissionCorrelation;
  /** What the card says in one line (the tool and the first path). Not written to the event log. */
  readonly title: string;
  readonly tool: string;
  readonly kind?: string;
  readonly paths: readonly string[];
  readonly pathCount: number;
  readonly host?: string;
  /** When it aborts, the question ends as `cancelled` (the attempt or the session ended). */
  readonly signal?: AbortSignal;
}

/** A question still waiting, as the API lists it. */
export interface PendingPermission extends Omit<PermissionAsk, 'signal'> {
  readonly id: string;
  /** ISO 8601, UTC. */
  readonly requestedAt: string;
  /** ISO 8601, UTC; `null` when the question has no deadline. */
  readonly deadlineAt: string | null;
}

/** A question that ended. */
export interface SettledPermission {
  readonly pending: PendingPermission;
  readonly verdict: PermissionVerdict;
  readonly by: PermissionSettledBy;
  readonly waitedMs: number;
}

/** What the Producer answers. */
export type PermissionProducerAnswer = 'allow' | 'reject';

/** Raised by {@link AsyncPermission.answer} for a question that is not waiting (never asked or already closed). */
export class PermissionNotPending extends Error {
  readonly requestId: string;
  constructor(requestId: string) {
    super(`No permission request ${requestId} is waiting`);
    this.name = 'PermissionNotPending';
    this.requestId = requestId;
  }
}

export interface AsyncPermission {
  /** Pauses until the Producer answers, the deadline passes or `signal` aborts; never rejects. */
  ask(ask: PermissionAsk): Promise<PermissionVerdict>;
  /** The questions waiting, oldest first; of one scenario when `scenarioId` is given. */
  pending(scenarioId?: string): readonly PendingPermission[];
  /** The Producer's answer to a waiting question. @throws PermissionNotPending */
  answer(requestId: string, answer: PermissionProducerAnswer): SettledPermission;
}
