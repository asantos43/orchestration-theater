// SPDX-License-Identifier: MPL-2.0
import { useMemo } from 'react';
import { useDaemonStores, useStoreState } from '../../api-context.js';

/**
 * A number that grows when an event of a kind the panel cares about arrives: the id of the last
 * event whose type `match` accepts (0 when none came, and in the `sample` data mode). A panel puts
 * it among the `deps` of `useLoad`, so it reads the daemon again as the TUI tabs do on the same
 * events. `match` must not change between renders (declare it at module level).
 */
export function useEventSignal(match: (type: string) => boolean): number {
  const state = useStoreState(useDaemonStores()?.events);
  return useMemo(() => {
    let last = 0;
    for (const event of state?.events ?? []) {
      if (event.id > last && match(event.type)) last = event.id;
    }
    return last;
  }, [state, match]);
}

/** The matcher of a list of exact types and of prefixes (`profile.` takes `profile.login.failed`). */
export function eventMatcher(
  exact: readonly string[],
  prefixes: readonly string[] = [],
): (type: string) => boolean {
  return (type) => exact.includes(type) || prefixes.some((prefix) => type.startsWith(prefix));
}
