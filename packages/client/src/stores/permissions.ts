// SPDX-License-Identifier: MPL-2.0
import {
  PermissionDeniedPayloadSchema,
  PermissionExpiredPayloadSchema,
  PermissionGrantedPayloadSchema,
  PermissionRequestedPayloadSchema,
  type ApiPendingPermission,
} from '@otheater/protocol';
import {
  clearStale,
  emptySync,
  markStale,
  payloadOf,
  without,
  type EventReducer,
  type SyncFields,
} from './core.js';

/**
 * The permission questions that wait for the Producer (Phase 12, P15, D6), by scenario.
 * [proposta] Built from the four events (`permission.requested`, `.granted`, `.denied`,
 * `.expired`) and from `GET /v1/scenarios/:id/permissions`:
 * - `permission.requested` adds the question at once, with everything the event carries, and marks
 *   the scenario to be read again: the event leaves out the title of the tool call (it may carry a
 *   secret the model typed), so the read is what brings it. Until then `title` is `''`;
 * - `permission.granted`, `.denied` and `.expired` take the question out (whoever answered, this
 *   client or another one). When a read of the scenario is in flight the key is marked again, so a
 *   read that started before the answer cannot bring the question back;
 * - the read has the last word: it replaces the list of the scenario and says `enabled`
 *   (`permissions.async`).
 * The snapshot of the hub does not read it: a screen asks with `loadPermissions(scenarioId)`.
 */

export interface PermissionsState extends SyncFields {
  /** The questions of each scenario that wait, oldest first. */
  readonly byScenario: Readonly<Record<string, readonly ApiPendingPermission[]>>;
  /** `permissions.async` as the last read said it; a scenario never read is not here. */
  readonly enabled: Readonly<Record<string, boolean>>;
}

export function initialPermissions(): PermissionsState {
  return { ...emptySync(), byScenario: {}, enabled: {} };
}

function sorted(items: readonly ApiPendingPermission[]): readonly ApiPendingPermission[] {
  return [...items].sort(
    (a, b) =>
      (a.requestedAt < b.requestedAt ? -1 : a.requestedAt > b.requestedAt ? 1 : 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** Takes the question `requestId` out of the scenario that holds it; the same state when none does. */
function remove(
  state: PermissionsState,
  requestId: string,
  scenarioId: string | undefined,
): PermissionsState {
  const scenarios =
    scenarioId === undefined
      ? Object.keys(state.byScenario)
      : scenarioId in state.byScenario
        ? [scenarioId]
        : [];
  let next = state;
  for (const id of scenarios) {
    const list = next.byScenario[id] ?? [];
    if (!list.some((item) => item.id === requestId)) continue;
    next = {
      ...next,
      byScenario: { ...next.byScenario, [id]: list.filter((item) => item.id !== requestId) },
    };
    if (state.stale[id] !== undefined) next = markStale(next, id);
  }
  return next;
}

export const reducePermissions: EventReducer<PermissionsState> = (state, event) => {
  switch (event.type) {
    case 'permission.requested': {
      const payload = payloadOf(PermissionRequestedPayloadSchema, event);
      const scenarioId = event.scenarioId;
      if (payload === undefined || scenarioId === undefined) return state;
      const list = state.byScenario[scenarioId] ?? [];
      if (list.some((item) => item.id === payload.requestId)) return markStale(state, scenarioId);
      const item: ApiPendingPermission = {
        id: payload.requestId,
        scenarioId,
        source: payload.source,
        sessionId: payload.sessionId,
        ...(payload.playId === undefined ? {} : { playId: payload.playId }),
        ...(payload.demandId === undefined ? {} : { demandId: payload.demandId }),
        ...(payload.attemptId === undefined ? {} : { attemptId: payload.attemptId }),
        title: '',
        tool: payload.tool,
        ...(payload.kind === undefined ? {} : { kind: payload.kind }),
        paths: payload.paths,
        pathCount: payload.pathCount,
        ...(payload.host === undefined ? {} : { host: payload.host }),
        requestedAt: new Date(event.timestamp).toISOString(),
        deadlineAt: payload.deadlineAt,
      };
      return markStale(
        { ...state, byScenario: { ...state.byScenario, [scenarioId]: sorted([...list, item]) } },
        scenarioId,
      );
    }
    case 'permission.granted': {
      const payload = payloadOf(PermissionGrantedPayloadSchema, event);
      return payload === undefined ? state : remove(state, payload.requestId, event.scenarioId);
    }
    case 'permission.denied': {
      const payload = payloadOf(PermissionDeniedPayloadSchema, event);
      return payload === undefined ? state : remove(state, payload.requestId, event.scenarioId);
    }
    case 'permission.expired': {
      const payload = payloadOf(PermissionExpiredPayloadSchema, event);
      return payload === undefined ? state : remove(state, payload.requestId, event.scenarioId);
    }
    case 'scenario.archived': {
      const id = event.scenarioId;
      if (id === undefined || !(id in state.byScenario)) return state;
      return { ...state, byScenario: without(state.byScenario, id) };
    }
    default:
      return state;
  }
};

/** The answer of a read of one scenario: its questions that wait, and whether the daemon asks. */
export function settlePermissions(
  state: PermissionsState,
  scenarioId: string,
  revision: number,
  read: { readonly enabled: boolean; readonly permissions: readonly ApiPendingPermission[] } | null,
): PermissionsState {
  const next: PermissionsState =
    read === null
      ? { ...state, byScenario: without(state.byScenario, scenarioId) }
      : {
          ...state,
          loaded: true,
          byScenario: { ...state.byScenario, [scenarioId]: sorted(read.permissions) },
          enabled: { ...state.enabled, [scenarioId]: read.enabled },
        };
  return clearStale(next, scenarioId, revision);
}

/** The question taken out at once (the Producer answered it here); the event confirms it. */
export function dropPermission(state: PermissionsState, requestId: string): PermissionsState {
  return remove(state, requestId, undefined);
}

const NONE: readonly ApiPendingPermission[] = [];

/** The questions of one scenario that wait, oldest first. */
export function selectScenarioPermissions(
  state: PermissionsState,
  scenarioId: string | undefined,
): readonly ApiPendingPermission[] {
  return scenarioId === undefined ? NONE : (state.byScenario[scenarioId] ?? NONE);
}

/** The questions of every scenario, oldest first. */
export function selectPendingPermissions(state: PermissionsState): ApiPendingPermission[] {
  return [...sorted(Object.values(state.byScenario).flat())];
}
