// SPDX-License-Identifier: MPL-2.0
import {
  ApiClientError,
  ApiRequestError,
  budgetView,
  usageView,
  type ApiClient,
  type BudgetView,
  type UsageGroup,
  type UsageView,
} from '@otheater/client';
import { API_ROUTES } from '@otheater/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';

/** What one reading of the two routes gave. */
export interface UsageReading {
  readonly usage: UsageView;
  readonly budget: BudgetView;
  /** When the reading was made (epoch ms). */
  readonly at: number;
}

export type UsageLoad =
  | { readonly status: 'loading' }
  /** The last read failed; `kept` is what the screen had before, if anything. */
  | {
      readonly status: 'error';
      readonly code: string;
      readonly kept: UsageReading | undefined;
    }
  | ({ readonly status: 'ready' } & UsageReading);

export interface UsageReader {
  readonly load: UsageLoad;
  /** Reads the two routes again now. */
  readonly refresh: () => void;
}

/** The kind of failure a reading ends in, by the words the catalog has (`usage.failed.*`). */
export function failureCode(error: unknown): string {
  if (error instanceof ApiRequestError) return error.code;
  if (error instanceof ApiClientError) return 'network';
  return 'internal';
}

/**
 * Reads `/v1/usage` and `/v1/budget` when the pane opens, when `groupBy` changes, on `refresh` and
 * every `refreshSeconds` while it is mounted (`0` turns the timer off): these two routes have no
 * event in the stream, so reading is the only way to follow them. An answer that comes after a
 * newer request is dropped. The same reading as the TUI's Usage tab.
 */
export function useUsage(
  client: Pick<ApiClient, 'call'>,
  groupBy: UsageGroup,
  refreshSeconds: number,
): UsageReader {
  const [load, setLoad] = useState<UsageLoad>({ status: 'loading' });
  const latest = useRef(0);
  const last = useRef<UsageReading | undefined>(undefined);

  const read = useCallback((): void => {
    latest.current += 1;
    const mine = latest.current;
    void Promise.all([
      client.call(API_ROUTES.getUsage, { query: groupBy === 'none' ? {} : { by: groupBy } }),
      client.call(API_ROUTES.getBudget),
    ]).then(
      ([usage, budget]) => {
        if (mine !== latest.current) return;
        const reading = { usage: usageView(usage), budget: budgetView(budget), at: Date.now() };
        last.current = reading;
        setLoad({ status: 'ready', ...reading });
      },
      (error: unknown) => {
        if (mine !== latest.current) return;
        setLoad({ status: 'error', code: failureCode(error), kept: last.current });
      },
    );
  }, [client, groupBy]);

  useEffect(() => {
    read();
    if (refreshSeconds <= 0) return undefined;
    const timer = setInterval(read, refreshSeconds * 1000);
    return () => {
      clearInterval(timer);
      // An answer in flight belongs to a screen that no longer asks.
      latest.current += 1;
    };
  }, [read, refreshSeconds]);

  return { load, refresh: read };
}
