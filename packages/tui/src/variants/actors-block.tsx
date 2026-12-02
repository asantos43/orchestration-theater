// SPDX-License-Identifier: MPL-2.0
import type { DaemonStores } from '@otheater/client';
import { useMemo } from 'react';
import { useNow } from '../tabs/use-now.js';
import { useStoreValue } from '../use-store-value.js';
import { useSay, type Line } from './lines.js';
import { actorRowsFrom, stateRowsLines, type ActorSource } from './state-rows.js';

/**
 * The block "Atores do turno" of the chat in three columns (variant `drawFila` of the mockup,
 * N403): one row per Actor of the scenario, from `activity.actors`. [proposta] The frames of the
 * spinner follow the clock of the screen (one per second); no Actor is drawn as waiting for the
 * person yet, because no event says a permission was asked (P15).
 */

const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const;

export interface ActorsBlock {
  /** The lines to draw above the messages (none when no Actor runs, or the layout has two columns). */
  readonly lines: readonly Line[];
}

export function useActorsBlock(
  stores: DaemonStores,
  scenarioId: string | undefined,
  width: number,
  maxRows: number,
  enabled: boolean,
  clock: () => number,
): ActorsBlock {
  const say = useSay();
  const actors = useStoreValue(stores.activity, (state) => state.actors);
  const plays = useStoreValue(stores.plays, (state) => state.byId);
  const demands = useStoreValue(stores.demands, (state) => state.byPlay);
  const mine = useMemo(
    () =>
      Object.values(actors).filter((actor) => {
        const play = actor.playId === undefined ? undefined : plays[actor.playId];
        return play?.scenarioId === scenarioId;
      }),
    [actors, plays, scenarioId],
  );
  const now = useNow(clock, enabled && mine.length > 0);
  return useMemo(() => {
    if (!enabled || mine.length === 0 || maxRows < 1) return { lines: [] };
    const sources: ActorSource[] = mine.map((actor) => ({
      key: actor.key,
      playId: actor.playId,
      demandId: actor.demandId,
      executor: actor.executor,
      startedAt: actor.startedAt,
      paused: actor.paused,
    }));
    const rows = actorRowsFrom(sources, {
      now,
      say,
      waiting: new Set(),
      nameOf: (actor) => {
        const demand = demands[actor.playId ?? '']?.demands.find((d) => d.id === actor.demandId);
        return demand === undefined ? undefined : `${demand.id} ${demand.title}`;
      },
    });
    const all = stateRowsLines(rows, false, {
      width,
      say,
      spinner: SPINNER[Math.floor(now / 1000) % SPINNER.length] ?? '⠋',
    });
    // Too tall for the room: only the header, folded, so the messages keep their rows.
    const lines =
      all.length + 1 <= maxRows
        ? [...all, []]
        : stateRowsLines(rows, true, { width, say, spinner: '' });
    return { lines: lines.slice(0, maxRows) };
  }, [enabled, mine, maxRows, now, say, demands, width]);
}
