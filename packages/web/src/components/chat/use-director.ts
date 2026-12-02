// SPDX-License-Identifier: MPL-2.0
import { directorViewOf, type ApiClient, type DirectorPickView } from '@otheater/client';
import { API_ROUTES } from '@otheater/protocol';
import { useCallback, useEffect, useState } from 'react';

/** Makes the key of an idempotent call (the same one the TUI sends: a random id). */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

export interface DirectorControl {
  /** What `/director` says of this scenario; `undefined` until it answers or when it cannot. */
  readonly view: DirectorPickView | undefined;
  /** Runs a line of `/director`, `/model` or `/effort` and reads the view again. */
  readonly run: (line: string) => Promise<void>;
}

/**
 * The Director of the scenario (P14 of Phase 9, N242): the view comes from the command `/director`
 * and the picks go through `/director`, `/model` and `/effort` on the route of the commands, so the
 * web and the command give the same result and no route is needed. Read again when `refresh`
 * changes (the Director's state, a turn, the connection, a new entry of the chat).
 */
export function useDirector(
  client: ApiClient | undefined,
  scenarioId: string | undefined,
  refresh: string,
): DirectorControl {
  const [view, setView] = useState<DirectorPickView | undefined>(undefined);
  const [tick, setTick] = useState(0);
  const call = useCallback(
    (line: string) => {
      if (client === undefined || scenarioId === undefined) {
        return Promise.reject(new Error('no scenario'));
      }
      return client.call(API_ROUTES.runScenarioCommand, {
        params: { scenarioId },
        body: { text: line, confirm: false },
        headers: { 'idempotency-key': newIdempotencyKey() },
      });
    },
    [client, scenarioId],
  );
  useEffect(() => {
    if (client === undefined || scenarioId === undefined) {
      setView(undefined);
      return undefined;
    }
    let live = true;
    call('/director').then(
      (result) => {
        if (live) setView(directorViewOf(result.data));
      },
      () => {
        if (live) setView(undefined);
      },
    );
    return () => {
      live = false;
    };
  }, [client, scenarioId, call, refresh, tick]);
  const run = useCallback(
    async (line: string): Promise<void> => {
      try {
        await call(line);
      } finally {
        setTick((n) => n + 1);
      }
    },
    [call],
  );
  return { view, run };
}
