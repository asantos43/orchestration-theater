// SPDX-License-Identifier: MPL-2.0
import { useEffect, useState } from 'react';
import { useApiClient } from '../api-context.js';
import {
  curtainPlayedBefore,
  curtainPlays,
  DEFAULT_ABOUT_CURTAIN_MODE,
  markCurtainPlayed,
  prefersReducedMotion,
  readCurtainMode,
  type AboutCurtainMode,
} from './curtain.js';

/**
 * How long the screen waits for `web.about.curtain` before it uses the default. The key is read
 * from the daemon; with none (or a slow one) the curtain must not hold the screen back.
 */
export const CURTAIN_CONFIG_WAIT_MS = 1500;

/**
 * What the curtain does each time the screen is shown:
 *   `wait`   the mode is not known yet; the curtain stays closed, nothing else shows;
 *   `play`   the curtain opens with the animation;
 *   `still`  it shows open (`off`, reduced motion, or `once` after the first time).
 */
export type CurtainPhase = 'wait' | 'play' | 'still';

/**
 * Decides the phase when the screen is shown (it runs once per mount, so each time the screen is
 * shown). `mode` fixes the mode and skips the read of the configuration (the splash, which has no
 * session, and the tests).
 */
export function useCurtainPhase(mode?: AboutCurtainMode): CurtainPhase {
  const client = useApiClient();
  const [phase, setPhase] = useState<CurtainPhase>(() =>
    mode !== undefined || client === undefined
      ? decide(mode ?? DEFAULT_ABOUT_CURTAIN_MODE)
      : 'wait',
  );

  // `once` counts the first time the curtain opens in the session; deciding does not mark it, so a
  // render that React repeats (StrictMode) reads the same answer.
  useEffect(() => {
    if (phase === 'play') markCurtainPlayed();
  }, [phase]);

  useEffect(() => {
    if (mode !== undefined || client === undefined) return undefined;
    let live = true;
    let settled = false;
    // The first answer wins: a read that comes after the wait must not change what already shows.
    const settle = (found: AboutCurtainMode): void => {
      if (!live || settled) return;
      settled = true;
      setPhase(decide(found));
    };
    const timer = setTimeout(() => {
      settle(DEFAULT_ABOUT_CURTAIN_MODE);
    }, CURTAIN_CONFIG_WAIT_MS);
    readCurtainMode(client).then(
      (found) => {
        clearTimeout(timer);
        settle(found);
      },
      () => {
        clearTimeout(timer);
        settle(DEFAULT_ABOUT_CURTAIN_MODE);
      },
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, mode]);

  return phase;
}

/** The phase for a mode, reading the browser (reduced motion and the session). */
function decide(mode: AboutCurtainMode): CurtainPhase {
  const plays = curtainPlays({
    mode,
    reducedMotion: prefersReducedMotion(),
    playedBefore: curtainPlayedBefore(),
  });
  return plays ? 'play' : 'still';
}
