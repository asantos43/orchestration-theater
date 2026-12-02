// SPDX-License-Identifier: MPL-2.0
import type { ContextColumnMode, DaemonStores } from '@otheater/client';
import { waitKey } from '@otheater/client';
import { useEffect, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Frame } from '../layout/frame.js';
import { useDensity, frameInner } from '../layout/density-context.js';
import { useStoreValue } from '../use-store-value.js';
import { attentionLines, visibleItems, type AttentionItem } from './attention.js';
import { changedFiles, type ChangedFile } from './diff.js';
import { seg, spread, StyledLines, useSay, type Line, type Say } from './lines.js';
import { localClock, quotaWarnings, type QuotaAccount } from './quota-table.js';

/**
 * The context column of the three-column layout (variant `drawTres` of the mockup, N403):
 * the files the scenario changed (`changes`) or the attention queue (`attention`). `auto`
 * shows the queue while something needs the person and the changes otherwise. [proposta] It
 * only shows; the keys of the queue (`^O`, `x`) wait for the registry of shortcuts.
 */

/** What the column shows, from the setting and from what is in the queue. */
export function resolveContext(
  mode: ContextColumnMode,
  attentionCount: number,
): 'changes' | 'attention' {
  if (mode === 'auto') return attentionCount > 0 ? 'attention' : 'changes';
  return mode;
}

/** The files, one per line, with `+n −m` at the right. */
export function changesLines(files: readonly ChangedFile[], width: number, say: Say): Line[] {
  if (files.length === 0)
    return [[seg(say('variants.context.noChanges'), undefined, { dim: true })]];
  return files.map((file) =>
    spread(
      [seg(file.path)],
      [seg(`+${String(file.added)} −${String(file.removed)}`, undefined, { dim: true })],
      width,
    ),
  );
}

export interface ContextData {
  readonly files: readonly ChangedFile[];
  readonly attention: readonly AttentionItem[];
}

/** What the stores know about the scenario: the files its demands changed and what waits for the person. */
export function useContextData(
  stores: DaemonStores,
  scenarioId: string | undefined,
  accounts: readonly QuotaAccount[],
  say: Say,
  now: number,
  clock: (timestamp: number) => string,
  wantsFiles: boolean,
): ContextData {
  const plays = useStoreValue(stores.plays, (state) => state.byId);
  const demands = useStoreValue(stores.demands, (state) => state.byPlay);
  const waiting = useStoreValue(stores.demands, (state) => state.waiting);
  const diffs = useStoreValue(stores.trajectories, (state) => state.diffs);
  const mine = useMemo(
    () => Object.values(plays).filter((play) => play.scenarioId === scenarioId),
    [plays, scenarioId],
  );
  useEffect(() => {
    if (!wantsFiles) return;
    for (const play of mine) {
      for (const demand of demands[play.id]?.demands ?? []) {
        void stores.loadDemandDiff(play.id, demand.id);
      }
    }
  }, [wantsFiles, mine, demands, stores]);
  const files = useMemo(() => {
    const seen = new Map<string, ChangedFile>();
    for (const play of mine) {
      for (const demand of demands[play.id]?.demands ?? []) {
        const diff = diffs[`${play.id}/${demand.id}`]?.value?.diff;
        for (const file of diff === undefined ? [] : changedFiles(diff)) {
          const before = seen.get(file.path);
          seen.set(file.path, {
            path: file.path,
            added: (before?.added ?? 0) + file.added,
            removed: (before?.removed ?? 0) + file.removed,
          });
        }
      }
    }
    return [...seen.values()].sort((a, b) => a.path.localeCompare(b.path));
  }, [mine, demands, diffs]);
  const attention = useMemo((): AttentionItem[] => {
    const items: AttentionItem[] = [];
    for (const play of mine) {
      for (const demand of demands[play.id]?.demands ?? []) {
        if (waiting[waitKey(play.id, demand.id)] === undefined) continue;
        items.push({
          id: `wait:${play.id}/${demand.id}`,
          level: 'blocked',
          title: say('variants.attention.waitTitle', { demand: `${demand.id} ${demand.title}` }),
          detail: say('variants.attention.waitDetail'),
        });
      }
    }
    return [...items, ...quotaWarnings(accounts, { now, say, clock })];
  }, [mine, demands, waiting, accounts, now, say, clock]);
  return { files, attention };
}

export interface ContextColumnProps {
  readonly stores: DaemonStores;
  readonly scenarioId: string | undefined;
  readonly width: number;
  readonly height: number;
  readonly mode: ContextColumnMode;
  /** The clock of the screen (epoch ms). */
  readonly now: () => number;
}

/** The accounts with a reading of their quota; `inUse` are the ones an Actor is on now. */
export function useQuotaAccounts(stores: DaemonStores): QuotaAccount[] {
  const byProfile = useStoreValue(stores.quotas, (state) => state.byProfile);
  const actors = useStoreValue(stores.activity, (state) => state.actors);
  return useMemo(() => {
    const used = new Set(
      Object.values(actors).map((actor) => `${actor.executor.client}/${actor.executor.profile}`),
    );
    return Object.values(byProfile)
      .map((status) => ({
        profile: status.profile,
        inUse: used.has(status.profile),
        windows: status.windows,
      }))
      .sort((a, b) => a.profile.localeCompare(b.profile));
  }, [byProfile, actors]);
}

/** The frame of the column, with the title and the count the mockup draws in its top line. */
export function ContextColumn(props: ContextColumnProps): ReactNode {
  const { t } = useTranslation();
  const { pad } = useDensity();
  const say = useSay();
  const accounts = useQuotaAccounts(props.stores);
  const inner = Math.max(1, frameInner(props.width, pad));
  const data = useContextData(
    props.stores,
    props.scenarioId,
    accounts,
    say,
    props.now(),
    localClock,
    props.mode !== 'attention',
  );
  const items = visibleItems(data.attention, new Set());
  const shown = resolveContext(props.mode, items.length);
  const lines =
    shown === 'attention'
      ? attentionLines(items, { width: inner, selected: items[0]?.id, say })
      : changesLines(data.files, inner, say);
  return (
    <Frame
      width={props.width}
      height={props.height}
      active={false}
      title={t(shown === 'attention' ? 'variants.attention.title' : 'variants.context.changes')}
      titleRight={String(shown === 'attention' ? items.length : data.files.length)}
      pad={pad}
    >
      <StyledLines lines={lines} />
    </Frame>
  );
}
