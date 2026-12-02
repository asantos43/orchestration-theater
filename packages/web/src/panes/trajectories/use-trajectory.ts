// SPDX-License-Identifier: MPL-2.0
import {
  DEFAULT_TRAJECTORIES,
  diffOwners,
  followedSubject,
  trajectoryOf,
  type DaemonStores,
  type FollowedSubject,
  type PlayTrajectoryState,
  type DemandDiffState,
} from '@otheater/client';
import type { Trajectory } from '@otheater/protocol';
import { useEffect, useMemo } from 'react';
import { useStoreState } from '../../api-context.js';

/** What the Trajectories pane shows of one scenario, worked out from the stores of the client. */
export interface TrajectoryData {
  /** The play or direct session the pane follows. */
  readonly subject: FollowedSubject | undefined;
  readonly held: PlayTrajectoryState | undefined;
  readonly trajectory: Trajectory | undefined;
  /** The diffs read so far, by `playId/demandId`. */
  readonly diffs: Readonly<Record<string, DemandDiffState>>;
  /** The demand each attempt (numbered from 1) owns the diff of. */
  readonly owners: ReadonlyMap<number, string>;
  /** The attempt on screen, as an index of `trajectory.attempts`: the one chosen, or the last; -1 for none. */
  readonly index: number;
}

/**
 * Follows the trajectory of the latest play (or direct session) of a scenario, as the TUI's
 * Trajectories tab does: the history is read once, the stream keeps it live, and the diff of the
 * attempt on screen (`chosen`, an attempt id; the last one by default) is read when it is shown.
 */
export function useTrajectoryData(
  stores: DaemonStores,
  scenarioId: string | undefined,
  chosen: string | undefined,
  config = DEFAULT_TRAJECTORIES,
): TrajectoryData {
  const plays = useStoreState(stores.plays)?.byId;
  const state = useStoreState(stores.trajectories);
  const direct = state?.direct;
  const subject = useMemo(
    () =>
      plays === undefined || direct === undefined
        ? undefined
        : followedSubject(plays, direct, scenarioId, config.follow),
    [plays, direct, scenarioId, config.follow],
  );
  const playId = subject?.id;
  const held = playId === undefined ? undefined : state?.plays[playId];
  const diffs = state?.diffs;
  const trajectory = useMemo(
    () =>
      playId === undefined || held === undefined ? undefined : trajectoryOf(playId, held.events),
    [playId, held],
  );
  const owners = useMemo(
    () => (trajectory === undefined ? new Map<number, string>() : diffOwners(trajectory)),
    [trajectory],
  );
  const isDirect = subject?.kind === 'direct';

  useEffect(() => {
    stores.setTrajectoryKeep(config.keep);
  }, [stores, config.keep]);
  useEffect(() => {
    if (scenarioId !== undefined && config.follow !== 'play') {
      void stores.loadDirectSessions(scenarioId);
    }
  }, [stores, scenarioId, config.follow]);
  useEffect(() => {
    if (playId === undefined) return;
    if (isDirect) void stores.loadDirectTrajectory(playId);
    else void stores.loadTrajectory(playId);
  }, [stores, playId, isDirect]);

  const attempts = trajectory?.attempts ?? [];
  const chosenIndex = attempts.findIndex((attempt) => attempt.attemptId === chosen);
  const index = chosenIndex >= 0 ? chosenIndex : attempts.length - 1;
  const wantedDemand = index < 0 ? undefined : owners.get(index + 1);
  const diffKnown =
    playId === undefined || wantedDemand === undefined
      ? true
      : diffs?.[`${playId}/${wantedDemand}`] !== undefined;
  useEffect(() => {
    if (playId === undefined || isDirect || wantedDemand === undefined || diffKnown) return;
    void stores.loadDemandDiff(playId, wantedDemand);
  }, [stores, playId, isDirect, wantedDemand, diffKnown]);

  return { subject, held, trajectory, diffs: diffs ?? {}, owners, index };
}
