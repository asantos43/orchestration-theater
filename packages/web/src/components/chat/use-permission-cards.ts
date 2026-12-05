// SPDX-License-Identifier: MPL-2.0
import {
  answerPermissionCard,
  scenarioPermissionCards,
  type DaemonStores,
  type PermissionCardView,
  type PermissionChoice,
} from '@otheater/client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStoreState } from '../../api-context.js';

/** How often the time left on a card is drawn again, in milliseconds. */
export const PERMISSION_TICK_MS = 1000;

export interface PermissionCards {
  /** The questions of the scenario that still wait, oldest first. */
  readonly cards: readonly PermissionCardView[];
  /** The questions whose answer is on its way. */
  readonly busy: ReadonlySet<string>;
  /** The questions whose last answer failed. */
  readonly failed: ReadonlySet<string>;
  readonly answer: (requestId: string, choice: PermissionChoice) => void;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The permission questions of a scenario for the chat (Phase 12, P15, parte 2): the store
 * `permissions` of the client (the events `permission.*` and the read of the scenario), the time
 * counted every second so a card goes away at its deadline without waiting for the event, and the
 * answer through the client's `answerPermissionCard`. `now` is the clock (a test gives its own).
 */
export function usePermissionCards(
  stores: DaemonStores | undefined,
  scenarioId: string | undefined,
  now: () => number = Date.now,
): PermissionCards {
  const state = useStoreState(stores?.permissions);
  const [moment, setMoment] = useState(now);
  const [busy, setBusy] = useState<ReadonlySet<string>>(NONE);
  const [failed, setFailed] = useState<ReadonlySet<string>>(NONE);
  const sending = useRef(new Set<string>());

  useEffect(() => {
    if (stores === undefined || scenarioId === undefined) return;
    stores.loadPermissions(scenarioId).catch(() => undefined);
  }, [stores, scenarioId]);

  const waiting =
    state !== undefined &&
    scenarioId !== undefined &&
    (state.byScenario[scenarioId]?.length ?? 0) > 0;
  useEffect(() => {
    if (!waiting) return undefined;
    setMoment(now());
    const timer = setInterval(() => {
      setMoment(now());
    }, PERMISSION_TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, [waiting, now]);

  const cards = useMemo(
    () =>
      state === undefined
        ? []
        : scenarioPermissionCards(state, scenarioId, Math.max(moment, now())),
    [state, scenarioId, moment, now],
  );

  const answer = useCallback(
    (requestId: string, choice: PermissionChoice): void => {
      if (stores === undefined || sending.current.has(requestId)) return;
      sending.current.add(requestId);
      setBusy(new Set(sending.current));
      void answerPermissionCard(stores, requestId, choice).then((outcome) => {
        sending.current.delete(requestId);
        setBusy(new Set(sending.current));
        setFailed((before) => {
          const next = new Set(before);
          if (outcome.kind === 'failed') next.add(requestId);
          else next.delete(requestId);
          return next;
        });
      });
    },
    [stores],
  );

  return { cards, busy, failed, answer };
}
