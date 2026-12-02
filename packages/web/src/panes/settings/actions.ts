// SPDX-License-Identifier: MPL-2.0
import {
  profileParams,
  unknownClientText,
  type ApiClient,
  type SettingsApi,
} from '@otheater/client';
import { API_ROUTES, type DrainProfileResult } from '@otheater/protocol';
import { useMemo } from 'react';
import { useDaemonStores, useStoreState } from '../../api-context.js';
import type { TuiTranslate } from '../../tui-translate.js';
import { messageOf } from '../shared/use-load.js';

/** The tone of a message of the page (`.note ok`, `.note warn`, `.note err`). */
export type Tone = 'ok' | 'warn' | 'err';

/** What a page of the Settings tab can ask of the shell of the tab. */
export interface PageTools {
  readonly api: SettingsApi;
  readonly client: ApiClient;
  readonly say: (text: string, tone: Tone) => void;
  /** Runs a command of the daemon: one at a time, and what it refuses is said on the page. */
  readonly act: (command: () => Promise<void>) => Promise<void>;
  readonly busy: boolean;
  /** Reads the page again (the events do it too; this is for the commands that must show at once). */
  readonly reload: () => void;
}

/** The text of a refusal: the clients the daemon cannot run have their own words, the rest its message. */
export function failureText(error: unknown, tui: TuiTranslate): string {
  return unknownClientText(error, tui) ?? messageOf(error);
}

/** `POST /v1/profiles/:client/:name/drain`: no new sessions for the account; the running ones finish. */
export function drainProfile(client: ApiClient, profileId: string): Promise<DrainProfileResult> {
  return client.call(API_ROUTES.drainProfile, {
    params: profileParams(profileId),
    body: undefined,
    headers: { 'idempotency-key': globalThis.crypto.randomUUID() },
  });
}

/** How a login of an account ended, as the stream said it (after the id the login started at). */
export interface LoginEnd {
  readonly worked: boolean;
  readonly reason: string;
}

/** The end of the login of `profileId` that started after event `sinceId`; `undefined` while it runs. */
export function useLoginEnd(
  profileId: string | undefined,
  sinceId: number | undefined,
): LoginEnd | undefined {
  const state = useStoreState(useDaemonStores()?.events);
  return useMemo(() => {
    if (profileId === undefined || sinceId === undefined) return undefined;
    for (const event of state?.events ?? []) {
      if (event.id <= sinceId) continue;
      if (event.type !== 'profile.login.completed' && event.type !== 'profile.login.failed')
        continue;
      const payload = event.payload as Record<string, unknown>;
      if (payload.profileId !== profileId) continue;
      return {
        worked: event.type === 'profile.login.completed',
        reason: typeof payload.reason === 'string' ? payload.reason : 'error',
      };
    }
    return undefined;
  }, [state, profileId, sinceId]);
}

/** The id of the last event the stream delivered (0 when none): where a login says it started. */
export function lastEventId(stores: ReturnType<typeof useDaemonStores>): number {
  return (stores?.events.getState().events ?? []).reduce(
    (top, event) => Math.max(top, event.id),
    0,
  );
}
