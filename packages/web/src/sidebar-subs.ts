// SPDX-License-Identifier: MPL-2.0
import {
  DEFAULT_QUOTA,
  pluginsApiOf,
  settingsApiOf,
  shownQuotaPercent,
  type QuotaShowMode,
} from '@otheater/client';
import type { ApiProfile, ApiQuotaStatus, ApiQuotaWindow } from '@otheater/protocol';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useApiClient, useDaemonStores, useStoreState } from './api-context.js';
import { useLoad } from './panes/shared/use-load.js';
import { useQuotaShow } from './panes/shared/use-quota-show.js';
import { SAMPLE_SUBSCRIPTIONS } from './sample.js';

/** The count the mockup shows next to Plugins. */
const SAMPLE_PLUGIN_COUNT = 3;

/*
 * The subscriptions of the side bar: the quota of each account, from the daemon (P9 of docs/32) or
 * from the example data. The accounts come from `GET /v1/profiles` and the quota of each from the
 * `quotas` store, which the event stream keeps right, so a bar moves when the quota does.
 */

/** One row of the subscriptions: what `SubscriptionRow` and the rail draw. */
export interface SubRow {
  /** The key of the React row. */
  readonly key: string;
  /** The id of the account, `<client>/<name>`. */
  readonly id: string;
  readonly kind: 'plan' | 'api' | 'local';
  /**
   * Percent of the 5 hour window (plan) or of the ceiling (api and local), as `ui.quota.show` says
   * (N443): what is left of it or what was used. The bar and the text show this number.
   */
  readonly five: number;
  /** The part of the 5 hour window (or of the ceiling) that was used, whatever the mode: it decides the warning tone. */
  readonly fiveUsed: number;
  /** Percent of the 7 day window, the same way; only for a plan. */
  readonly week?: number;
  /** What `five` and `week` say; `undefined` for the example data of the mockup, which labels nothing. */
  readonly show?: QuotaShowMode;
  readonly resetFive?: string;
  readonly resetWeek?: string;
  /** The short text at the right of a row that is not a plan (`16% do teto`). */
  readonly side?: string;
}

/** The name of the window the bar of five hours and the thin bar of a week read. */
const FIVE_HOURS = '5h';
const SEVEN_DAYS = '7d';

function windowOf(
  quota: ApiQuotaStatus | null | undefined,
  name: string,
): ApiQuotaWindow | undefined {
  return quota?.windows.find((window) => window.window === name);
}

function worstOf(quota: ApiQuotaStatus | null | undefined): ApiQuotaWindow | undefined {
  let worst: ApiQuotaWindow | undefined;
  for (const window of quota?.windows ?? []) {
    if (worst === undefined || window.usedPercent > worst.usedPercent) worst = window;
  }
  return worst;
}

export function clampPercent(percent: number): number {
  return Math.max(0, Math.min(100, Math.round(percent)));
}

/** A moment as the hour, or the weekday and the hour, in the language of the person. */
export function momentText(ms: number, language: string, withDay: boolean): string {
  try {
    return new Intl.DateTimeFormat(language, {
      ...(withDay ? { weekday: 'short' } : {}),
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(11, 16);
  }
}

/**
 * The rows of the subscriptions for the accounts of the daemon. An account that was removed is
 * not listed. The numbers and the bars follow `ui.quota.show` (N330, N443; the TUI draws its bars
 * with the shown number too); an account with no reading of its quota shows empty bars.
 */
export function subscriptionRows(
  profiles: readonly ApiProfile[],
  quotas: Readonly<Record<string, ApiQuotaStatus>>,
  language: string,
  noReading: string,
  show: QuotaShowMode = DEFAULT_QUOTA.show,
): SubRow[] {
  const rows: SubRow[] = [];
  for (const entry of profiles) {
    const { profile } = entry;
    if (profile.state === 'removed') continue;
    const quota = quotas[profile.id] ?? entry.quota;
    if (profile.kind === 'api') {
      const worst = worstOf(quota);
      rows.push({
        key: profile.id,
        id: profile.id,
        kind: 'api',
        five: worst === undefined ? 0 : shownQuotaPercent(worst.usedPercent, show),
        fiveUsed: worst === undefined ? 0 : clampPercent(worst.usedPercent),
        show,
        side:
          worst === undefined
            ? noReading
            : `${String(shownQuotaPercent(clampPercent(worst.usedPercent), show))}%`,
      });
      continue;
    }
    const five = windowOf(quota, FIVE_HOURS) ?? worstOf(quota);
    const week = windowOf(quota, SEVEN_DAYS);
    rows.push({
      key: profile.id,
      id: profile.id,
      kind: 'plan',
      five: five === undefined ? 0 : shownQuotaPercent(five.usedPercent, show),
      fiveUsed: five === undefined ? 0 : clampPercent(five.usedPercent),
      show,
      ...(week === undefined ? {} : { week: shownQuotaPercent(week.usedPercent, show) }),
      ...(five?.resetsAt == null ? {} : { resetFive: momentText(five.resetsAt, language, false) }),
      ...(week?.resetsAt == null ? {} : { resetWeek: momentText(week.resetsAt, language, true) }),
    });
  }
  return rows;
}

/**
 * The subscriptions the side bar draws. `live` is true when they come from the daemon (then a
 * list that is still loading is empty); in the `sample` data mode they are the mockup's.
 */
export function useSidebarSubscriptions(): { readonly live: boolean; readonly rows: SubRow[] } {
  const { t, i18n } = useTranslation();
  const client = useApiClient();
  const stores = useDaemonStores();
  const quotas = useStoreState(stores?.quotas);
  const show = useQuotaShow();
  // A new account (or one that went away) is a new reading of the list; the quota of the accounts
  // that are already known moves with the store and needs no new reading.
  const known = Object.keys(quotas?.byProfile ?? {})
    .sort()
    .join('|');
  const { state } = useLoad(
    client === undefined ? undefined : () => settingsApiOf(client).profiles(),
    [client, known],
  );
  const language = i18n.language;
  const noReading = t('sidebar.noReading');
  const profiles = state.status === 'ready' ? state.data : undefined;
  const byProfile = quotas?.byProfile;
  return useMemo(() => {
    if (client === undefined) {
      const rows: SubRow[] = SAMPLE_SUBSCRIPTIONS.map((sub) => ({
        key: sub.key,
        id: sub.id,
        kind: sub.kind,
        five: sub.five,
        fiveUsed: sub.five,
        ...(sub.week === undefined ? {} : { week: sub.week }),
        ...(sub.resetFive === undefined ? {} : { resetFive: sub.resetFive }),
        ...(sub.resetWeek === undefined
          ? {}
          : { resetWeek: `${t(`days.${sub.resetWeek.day}`)} ${sub.resetWeek.time}` }),
        ...(sub.kind === 'plan' ? {} : { side: t(`sample.subs.${sub.key}.side`) }),
      }));
      return { live: false, rows };
    }
    return {
      live: true,
      rows: subscriptionRows(profiles ?? [], byProfile ?? {}, language, noReading, show),
    };
  }, [client, profiles, byProfile, language, noReading, show, t]);
}

/** The count next to Plugins: the installed ones from the daemon, or the mockup's three. */
export function useSidebarPluginCount(): number | undefined {
  const client = useApiClient();
  const { state } = useLoad(client === undefined ? undefined : () => pluginsApiOf(client).list(), [
    client,
  ]);
  if (client === undefined) return SAMPLE_PLUGIN_COUNT;
  return state.status === 'ready' ? state.data.length : undefined;
}
