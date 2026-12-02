// SPDX-License-Identifier: MPL-2.0
import { scenarioRows, type ScenarioMark, type ScenarioRow } from '@otheater/client';
import type { ApiScenario } from '@otheater/protocol';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useDaemonStores, useStoreState } from './api-context.js';
import type { Dot } from './sample.js';
import { SAMPLE_SCENARIOS } from './sample.js';

/*
 * The scenarios of the side bar, from the daemon (P2b of docs/32) or from the example data. The
 * marks and the order are the model of the client (`scenarioRows`), the one the TUI lists, so the
 * two interfaces agree; this file only gives each row the look of the mockup (the letter, the dot
 * and the line of status).
 */

/** `p` project, `t` task, `c` chat: the class of the icon in the mockup. */
export type ScenarioIconKind = 'p' | 't' | 'c';

export interface SidebarScenario {
  /** The id of the scenario (the key of a row; an identifier, not translated). */
  readonly id: string;
  /** What the row shows as its name. */
  readonly name: string;
  readonly kind: ScenarioIconKind;
  /** The letter on the rail. */
  readonly initial: string;
  readonly dot: Dot;
  /** The small line under the name, already in the language of the person. */
  readonly status: string;
}

const ICON_OF_KIND: Readonly<Record<ApiScenario['kind'], ScenarioIconKind>> = {
  project: 'p',
  task: 't',
  chat: 'c',
};

/** [proposta] The dot of a mark: the mockup's `run`, `wait` and `ok`; the stores carry no failure, so no `err`. */
const DOT_OF_MARK: Readonly<Record<ScenarioMark, Dot>> = {
  running: 'run',
  decision: 'wait',
  done: 'ok',
  idle: '',
};

export function initialOf(name: string): string {
  return (Array.from(name.trim())[0] ?? '?').toUpperCase();
}

/** The rows of the side bar for the scenarios of the daemon, in the order of the client's model. */
export function sidebarScenarios(
  rows: readonly ScenarioRow[],
  scenarios: Readonly<Record<string, ApiScenario>>,
  statusOf: (mark: ScenarioMark) => string,
): SidebarScenario[] {
  return rows.flatMap((row) => {
    const scenario = scenarios[row.id];
    if (scenario === undefined) return [];
    return [
      {
        id: row.id,
        name: row.name,
        kind: ICON_OF_KIND[scenario.kind],
        initial: initialOf(row.name),
        dot: DOT_OF_MARK[row.mark],
        status: statusOf(row.mark),
      },
    ];
  });
}

/** What the filter chips of the side bar keep: `all`, or the kind of the icon they show. */
export const FILTER_KIND: Readonly<Record<string, ScenarioIconKind | undefined>> = {
  all: undefined,
  projects: 'p',
  tasks: 't',
  chats: 'c',
};

export interface SidebarScenarios {
  /** `false` in the `sample` data mode. */
  readonly live: boolean;
  /** `false` until the first snapshot of the daemon is in. */
  readonly loaded: boolean;
  readonly items: readonly SidebarScenario[];
}

/** The scenarios of the side bar: the live ones in `api` mode, the mockup's examples in `sample`. */
export function useSidebarScenarios(): SidebarScenarios {
  const { t } = useTranslation();
  const stores = useDaemonStores();
  const scenarios = useStoreState(stores?.scenarios);
  const plays = useStoreState(stores?.plays);
  const decisions = useStoreState(stores?.decisions);

  const live = useMemo<readonly SidebarScenario[]>(() => {
    if (scenarios === undefined) return [];
    const rows = scenarioRows(scenarios.byId, plays?.byId ?? {}, decisions?.byScenario ?? {});
    return sidebarScenarios(rows, scenarios.byId, (mark) => t(`sidebar.status.${mark}`));
  }, [scenarios, plays, decisions, t]);

  const sample = useMemo<readonly SidebarScenario[]>(
    () =>
      SAMPLE_SCENARIOS.map((s) => ({
        id: s.id,
        name: s.id,
        kind: s.kind,
        initial: s.initial,
        dot: s.dot,
        status: t(`sample.scenarios.${s.id}`),
      })),
    [t],
  );

  if (stores === undefined) return { live: false, loaded: true, items: sample };
  return { live: true, loaded: scenarios?.loaded === true, items: live };
}
