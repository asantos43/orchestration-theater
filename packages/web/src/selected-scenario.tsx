// SPDX-License-Identifier: MPL-2.0
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useDaemonStores } from './api-context.js';

/*
 * The scenario the side bar has selected, shared with the panes that are about one scenario (the
 * Overview and the Trajectories of P8). The mockup opens with its first example selected; with the
 * daemon, nothing is selected until the person picks one. [proposta]
 */

/** The example the mockup opens with (`sample` data mode). */
export const SAMPLE_SELECTED_SCENARIO = 'loja-api';

export interface SelectedScenario {
  /** The id of the selected scenario, or `undefined` when none is. */
  readonly selected: string | undefined;
  readonly select: (id: string) => void;
}

const SelectedScenarioContext = createContext<SelectedScenario | undefined>(undefined);

export function SelectedScenarioProvider(props: { readonly children: ReactNode }) {
  const live = useDaemonStores() !== undefined;
  const [selected, select] = useState<string | undefined>(
    live ? undefined : SAMPLE_SELECTED_SCENARIO,
  );
  const value = useMemo<SelectedScenario>(() => ({ selected, select }), [selected]);
  return (
    <SelectedScenarioContext.Provider value={value}>
      {props.children}
    </SelectedScenarioContext.Provider>
  );
}

const NONE: SelectedScenario = {
  selected: undefined,
  select() {
    // No provider: nothing keeps the choice.
  },
};

/** The selected scenario and how to change it. Outside the provider nothing is selected. */
export function useSelectedScenario(): SelectedScenario {
  return useContext(SelectedScenarioContext) ?? NONE;
}
