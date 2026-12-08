// SPDX-License-Identifier: MPL-2.0
import type { ApiClient } from '@otheater/client';
import { API_ROUTES } from '@otheater/protocol';

/*
 * The curtain of the About screen (Phase 13, P12) and its key, `web.about.curtain` [proposta]:
 *   auto  the curtain opens each time the screen is shown (the default);
 *   once  it opens only the first time of the session of the browser;
 *   off   it is always shown open.
 * With `prefers-reduced-motion: reduce` it is shown open in every mode.
 */

export type AboutCurtainMode = 'auto' | 'once' | 'off';

export const ABOUT_CURTAIN_MODES: readonly AboutCurtainMode[] = ['auto', 'once', 'off'];

export const DEFAULT_ABOUT_CURTAIN_MODE: AboutCurtainMode = 'auto';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The mode in the configuration the daemon gave (`GET /v1/config`), or the default. */
export function curtainModeFromConfig(config: Readonly<Record<string, unknown>>): AboutCurtainMode {
  const web = config.web;
  const about = isRecord(web) ? web.about : undefined;
  const curtain = isRecord(about) ? about.curtain : undefined;
  return ABOUT_CURTAIN_MODES.find((mode) => mode === curtain) ?? DEFAULT_ABOUT_CURTAIN_MODE;
}

/** Reads the mode from the daemon. A failure is the caller's to handle (the default stays). */
export async function readCurtainMode(client: ApiClient): Promise<AboutCurtainMode> {
  const answer = await client.call(API_ROUTES.getConfig, {});
  return curtainModeFromConfig(answer.config);
}

/** Whether the curtain animates this time: pure, so the rule is tested without a page. */
export function curtainPlays(input: {
  readonly mode: AboutCurtainMode;
  readonly reducedMotion: boolean;
  /** Whether the curtain already opened in this session of the browser. */
  readonly playedBefore: boolean;
}): boolean {
  if (input.reducedMotion || input.mode === 'off') return false;
  return input.mode === 'auto' || !input.playedBefore;
}

const PLAYED_KEY = 'otheater.web.about.curtain.played';

/** The subset of `sessionStorage` the curtain uses; a test passes its own. */
export interface CurtainStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserSession(): CurtainStorage | undefined {
  try {
    return typeof sessionStorage === 'undefined' ? undefined : sessionStorage;
  } catch {
    return undefined;
  }
}

/** Whether the curtain already opened in this session. A storage that is missing or throws reads as no. */
export function curtainPlayedBefore(
  storage: CurtainStorage | undefined = browserSession(),
): boolean {
  try {
    return storage?.getItem(PLAYED_KEY) === '1';
  } catch {
    return false;
  }
}

/** Remembers that the curtain opened, for `once`. */
export function markCurtainPlayed(storage: CurtainStorage | undefined = browserSession()): void {
  try {
    storage?.setItem(PLAYED_KEY, '1');
  } catch {
    // Without a session storage `once` opens every time; nothing else depends on it.
  }
}

/** Whether the person asks for less movement. */
export function prefersReducedMotion(): boolean {
  try {
    return (
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}
