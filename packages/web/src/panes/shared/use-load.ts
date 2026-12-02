// SPDX-License-Identifier: MPL-2.0
import { useCallback, useEffect, useRef, useState } from 'react';

/** What a panel knows of something it asks of the daemon. */
export type Loaded<T> =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly message: string }
  | { readonly status: 'ready'; readonly data: T };

/** The text of a failure: the daemon's own message when it sent one. */
export function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === 'string' ? error : 'unknown error';
}

/**
 * Loads something from the daemon when the panel opens and again when `deps` change or `reload`
 * is called. With no `load` (the `sample` data mode) nothing is asked and the state stays `idle`.
 * A late answer of an older call is dropped. [proposta] The old data stays on screen while the
 * next reading runs, so a panel does not flash on every reload.
 */
export function useLoad<T>(
  load: (() => Promise<T>) | undefined,
  deps: readonly unknown[],
): { readonly state: Loaded<T>; readonly reload: () => void } {
  const [state, setState] = useState<Loaded<T>>(
    load === undefined ? { status: 'idle' } : { status: 'loading' },
  );
  const [tick, setTick] = useState(0);
  const serial = useRef(0);
  useEffect(() => {
    if (load === undefined) {
      setState({ status: 'idle' });
      return;
    }
    const mine = ++serial.current;
    setState((before) => (before.status === 'ready' ? before : { status: 'loading' }));
    load().then(
      (data) => {
        if (serial.current === mine) setState({ status: 'ready', data });
      },
      (error: unknown) => {
        if (serial.current === mine) setState({ status: 'error', message: messageOf(error) });
      },
    );
    return () => {
      serial.current += 1;
    };
    // `load` is a new function on every render; what decides a new reading is `deps` and `tick`.
  }, [...deps, tick]);
  const reload = useCallback(() => {
    setTick((n) => n + 1);
  }, []);
  return { state, reload };
}

/**
 * Runs a command of the daemon (`run`), keeping what the person must see: whether it is running
 * and the message of the last failure. `run` resolves to `true` when it worked.
 */
export function useCommand(): {
  readonly busy: boolean;
  readonly error: string | undefined;
  readonly run: (action: () => Promise<unknown>) => Promise<boolean>;
  readonly clear: () => void;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
      return true;
    } catch (failure) {
      if (alive.current) setError(messageOf(failure));
      return false;
    } finally {
      if (alive.current) setBusy(false);
    }
  }, []);
  const clear = useCallback(() => {
    setError(undefined);
  }, []);
  return { busy, error, run, clear };
}
