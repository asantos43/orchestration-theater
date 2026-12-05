// SPDX-License-Identifier: MPL-2.0
import {
  AsyncPermissionBroker,
  NotFound,
  PermissionNotPending,
  type AsyncPermission,
  type Clock,
  type PendingPermission,
  type PermissionCorrelation,
  type PermissionProducerAnswer,
  type PermissionRequest,
  type PermissionSource,
  type PermissionVerdict,
  type SessionPermissions,
  type SettledPermission,
  type Store,
} from '@otheater/core';
import {
  buildDaemonEvent,
  type ApiPendingPermission,
  type DaemonEventPayloads,
  type DaemonEventType,
} from '@otheater/protocol';
import { requestFieldsOf } from '../execution/permission-log.js';
import type { Logger } from '../logger.js';
import type { PermissionsConfig } from './permissions-config.js';

/**
 * The asynchronous approval of permissions of the daemon (Phase 12, P15, D6, N390). It wraps the
 * in-memory broker of the core, writes the four events (`permission.requested`, `.granted`,
 * `.denied`, `.expired`) and gives the sessions an `ask` function. With `permissions.async: off`
 * `askerFor` gives nothing, and the sessions keep today's synchronous policy.
 */

export interface AsyncPermissionServiceOptions {
  readonly store: Pick<Store, 'events'>;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly config: PermissionsConfig;
  /** For the tests: the ids of the questions. */
  readonly newId?: () => string;
}

/** Where a session asks from, and who the question belongs to. */
export interface PermissionAskerScope {
  readonly scenarioId: string;
  readonly source: PermissionSource;
  /** Read at each question: a lease may open its session after the scope was made. */
  readonly sessionId: () => string;
  readonly correlation: PermissionCorrelation;
  /** Aborts when the session or the attempt ends; what still waits then is closed as cancelled. */
  readonly signal?: AbortSignal;
}

const TITLE_MAX = 1024;

export class AsyncPermissionService {
  readonly #options: AsyncPermissionServiceOptions;
  readonly #broker: AsyncPermission;
  /** The events are written in the order they happened. */
  #chain: Promise<void> = Promise.resolve();

  constructor(options: AsyncPermissionServiceOptions) {
    this.#options = options;
    this.#broker = new AsyncPermissionBroker({
      clock: options.clock,
      deadlineMs: () => options.config.deadline,
      ...(options.newId === undefined ? {} : { newId: options.newId }),
      onRequested: (pending) => {
        this.#emit('permission.requested', pending, {
          requestId: pending.id,
          source: pending.source,
          sessionId: pending.sessionId,
          tool: pending.tool,
          ...(pending.kind === undefined ? {} : { kind: pending.kind }),
          paths: [...pending.paths],
          pathCount: pending.pathCount,
          ...(pending.host === undefined ? {} : { host: pending.host }),
          deadlineAt: pending.deadlineAt,
          ...pending.correlation,
        });
      },
      onSettled: (settled) => {
        this.#emitSettled(settled);
      },
    });
  }

  /** `permissions.async`: whether a session stops to ask. */
  enabled(): boolean {
    return this.#options.config.async === 'on';
  }

  /**
   * The function a session uses to ask the Producer, or `undefined` when `permissions.async` is
   * `off`. The question carries what the card needs; only the tool and the paths go to the events.
   */
  askerFor(scope: PermissionAskerScope): NonNullable<SessionPermissions['ask']> | undefined {
    if (!this.enabled()) return undefined;
    return (request: PermissionRequest): Promise<PermissionVerdict> => {
      const { tool, kind, paths, pathCount, host } = requestFieldsOf(request);
      return this.#broker.ask({
        scenarioId: scope.scenarioId,
        source: scope.source,
        sessionId: scope.sessionId(),
        correlation: scope.correlation,
        title: (request.title ?? '').slice(0, TITLE_MAX),
        tool,
        ...(kind === undefined ? {} : { kind }),
        paths,
        pathCount,
        ...(host === undefined ? {} : { host }),
        ...(scope.signal === undefined ? {} : { signal: scope.signal }),
      });
    };
  }

  /**
   * A write action of the browser asks the Producer (Phase 12, P16 part 2, `browser.write_approval`
   * with `browser.approval_channel`): the same queue, card and events as a request of a session.
   * `undefined` when `permissions.async` is `off`: nobody was asked. The question belongs to no
   * session, so `sessionId` is `browser:<callId>`; a call of an attempt is an `attempt`, any other a
   * `direct` one. The title is for the card and stays out of the events. Never rejects.
   */
  askBrowser(request: {
    readonly scenarioId: string;
    readonly tool: string;
    readonly title: string;
    readonly host: string;
    readonly callId: string;
    readonly correlation: {
      readonly playId?: string | undefined;
      readonly demandId?: string | undefined;
      readonly attemptId?: string | undefined;
    };
    readonly signal?: AbortSignal;
  }): Promise<PermissionVerdict> | undefined {
    if (!this.enabled()) return undefined;
    const correlation: PermissionCorrelation = {
      ...(request.correlation.playId === undefined ? {} : { playId: request.correlation.playId }),
      ...(request.correlation.demandId === undefined
        ? {}
        : { demandId: request.correlation.demandId }),
      ...(request.correlation.attemptId === undefined
        ? {}
        : { attemptId: request.correlation.attemptId }),
    };
    return this.#broker.ask({
      scenarioId: request.scenarioId,
      source: correlation.attemptId === undefined ? 'direct' : 'attempt',
      sessionId: `browser:${request.callId}`,
      correlation,
      title: request.title.slice(0, TITLE_MAX),
      tool: request.tool,
      kind: 'browser',
      paths: [],
      pathCount: 0,
      ...(request.host === '' ? {} : { host: request.host.slice(0, 256) }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    });
  }

  /** The questions of a scenario that wait, oldest first. */
  list(scenarioId: string): { enabled: boolean; permissions: ApiPendingPermission[] } {
    return {
      enabled: this.enabled(),
      permissions: this.#broker.pending(scenarioId).map(toApi),
    };
  }

  /** The Producer's answer. @throws NotFound when the question is no longer waiting. */
  answer(
    requestId: string,
    answer: PermissionProducerAnswer,
  ): { verdict: 'granted' | 'denied'; waitedMs: number } {
    try {
      const settled = this.#broker.answer(requestId, answer);
      return {
        verdict: settled.verdict === 'granted' ? 'granted' : 'denied',
        waitedMs: settled.waitedMs,
      };
    } catch (error) {
      if (error instanceof PermissionNotPending) {
        throw new NotFound(`No permission request ${requestId} is waiting`, { cause: error });
      }
      throw error;
    }
  }

  /** Resolves when the events of the questions closed so far are written (the tests and the shutdown use it). */
  flush(): Promise<void> {
    return this.#chain;
  }

  #emitSettled(settled: SettledPermission): void {
    const { pending, verdict, by, waitedMs } = settled;
    const base = {
      requestId: pending.id,
      sessionId: pending.sessionId,
      waitedMs,
      ...pending.correlation,
    };
    if (verdict === 'granted') {
      this.#emit('permission.granted', pending, { ...base, by: 'producer' });
    } else if (verdict === 'expired') {
      this.#emit('permission.expired', pending, base);
    } else {
      this.#emit('permission.denied', pending, {
        ...base,
        by: by === 'producer' ? 'producer' : 'session_ended',
      });
    }
  }

  #emit<T extends DaemonEventType>(
    type: T,
    pending: PendingPermission,
    payload: DaemonEventPayloads[T],
  ): void {
    const { correlation } = pending;
    this.#chain = this.#chain.then(async () => {
      try {
        await this.#options.store.events.append({
          ...buildDaemonEvent(type, payload),
          scenarioId: pending.scenarioId,
          ...(correlation.playId === undefined ? {} : { playId: correlation.playId }),
          ...(correlation.attemptId === undefined ? {} : { attemptId: correlation.attemptId }),
        });
      } catch (error) {
        this.#options.logger.error({ err: error, type }, 'a permission event was lost');
      }
    });
  }
}

function toApi(pending: PendingPermission): ApiPendingPermission {
  return {
    id: pending.id,
    scenarioId: pending.scenarioId,
    source: pending.source,
    sessionId: pending.sessionId,
    ...pending.correlation,
    title: pending.title,
    tool: pending.tool,
    ...(pending.kind === undefined ? {} : { kind: pending.kind }),
    paths: [...pending.paths],
    pathCount: pending.pathCount,
    ...(pending.host === undefined ? {} : { host: pending.host }),
    requestedAt: pending.requestedAt,
    deadlineAt: pending.deadlineAt,
  };
}
