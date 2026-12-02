// SPDX-License-Identifier: MPL-2.0
import {
  DEFAULT_OVERVIEW_SETTINGS,
  actorRows,
  currentPlay,
  demandRows,
  eventRows,
  pipelineView,
  type ActorRow,
  type DaemonStores,
  type DemandRow,
  type EventRow,
  type OverviewSettings,
  type PipelineView,
} from '@otheater/client';
import type { ApiPlay, ApiQuotaStatus } from '@otheater/protocol';
import { useEffect, useMemo, useState } from 'react';
import { useStoreState } from '../../api-context.js';

/** How many finished plays of each scenario the web reads, so the Overview of an idle scenario shows its last play. [proposta] */
export const FINISHED_PLAYS_READ = 1;

/** Everything the Overview shows of one scenario, worked out from the stores of the client. */
export interface OverviewData {
  /** The play the Overview is about: the newest open one, or the last one that finished. */
  readonly play: ApiPlay | undefined;
  readonly pipeline: PipelineView | undefined;
  readonly demands: readonly DemandRow[];
  /** The demands of the play were read (so an empty list means "the play has none"). */
  readonly demandsKnown: boolean;
  readonly actors: readonly ActorRow[];
  readonly events: readonly EventRow[];
  /** The quota of each profile the daemon knows, by profile name. */
  readonly quotas: readonly ApiQuotaStatus[];
  /** The ids of the plays paused now (as far as this client saw). */
  readonly pausedPlays: ReadonlySet<string>;
}

/** The clock of the time left of the Actors: read again every `everyMs` while `active`. */
export function useNow(active: boolean, everyMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => {
      setNow(Date.now());
    }, everyMs);
    return () => {
      clearInterval(timer);
    };
  }, [active, everyMs]);
  return now;
}

/**
 * Reads the stores of the client and nothing else: no REST call of its own, so the Overview
 * follows a whole play on the events the stores already apply (the same reading as the TUI's
 * Overview). The only calls are to the stores themselves: the last finished play of each scenario
 * (once) and the demands of a play the hub did not follow.
 */
export function useOverviewData(
  stores: DaemonStores,
  scenarioId: string | undefined,
  now: number,
  settings: OverviewSettings = DEFAULT_OVERVIEW_SETTINGS,
): OverviewData {
  const plays = useStoreState(stores.plays)?.byId;
  const demandState = useStoreState(stores.demands);
  const activity = useStoreState(stores.activity);
  const events = useStoreState(stores.events)?.events;
  const quotaState = useStoreState(stores.quotas);

  useEffect(() => {
    void stores.loadFinishedPlays(FINISHED_PLAYS_READ);
  }, [stores]);

  const own = useMemo(
    () =>
      scenarioId === undefined || plays === undefined
        ? []
        : Object.values(plays).filter((play) => play.scenarioId === scenarioId),
    [plays, scenarioId],
  );
  const play = useMemo(() => currentPlay(own), [own]);
  const playIds = useMemo(() => new Set(own.map((item) => item.id)), [own]);
  const byPlay = demandState?.byPlay;
  const waiting = demandState?.waiting;
  const parts = play === undefined ? undefined : byPlay?.[play.id];

  // A play the hub did not follow (a finished one) is asked for once.
  const playId = play?.id;
  const known = parts !== undefined;
  useEffect(() => {
    if (playId !== undefined && !known) stores.trackPlay(playId);
  }, [stores, playId, known]);

  const pausedPlays = useMemo(() => new Set(Object.keys(activity?.pausedPlays ?? {})), [activity]);
  const pipeline = useMemo(
    () =>
      play === undefined ? undefined : pipelineView(play, play.paused || pausedPlays.has(play.id)),
    [play, pausedPlays],
  );
  const demands = useMemo(
    () =>
      play === undefined || parts === undefined ? [] : demandRows(play.id, parts.demands, waiting),
    [play, parts, waiting],
  );
  const demandsByPlay = useMemo(
    () => Object.fromEntries(Object.entries(byPlay ?? {}).map(([id, item]) => [id, item.demands])),
    [byPlay],
  );
  const actors = useMemo(
    () => actorRows(activity?.actors ?? {}, demandsByPlay, playIds, now),
    [activity, demandsByPlay, playIds, now],
  );
  const eventList = useMemo(
    () =>
      scenarioId === undefined || events === undefined
        ? []
        : eventRows(
            events,
            { id: scenarioId, playIds },
            settings.hiddenEvents,
            settings.recentEvents,
          ),
    [events, scenarioId, playIds, settings.hiddenEvents, settings.recentEvents],
  );
  const quotas = useMemo(
    () =>
      Object.values(quotaState?.byProfile ?? {}).sort((a, b) => a.profile.localeCompare(b.profile)),
    [quotaState],
  );

  return {
    play,
    pipeline,
    demands,
    demandsKnown: known,
    actors,
    events: eventList,
    quotas,
    pausedPlays,
  };
}
