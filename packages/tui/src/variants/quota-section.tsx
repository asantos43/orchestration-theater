// SPDX-License-Identifier: MPL-2.0
import type { DaemonStores } from '@otheater/client';
import type { ReactNode } from 'react';
import { Section, type SectionControl } from '../layout/section.js';
import { useNow } from '../tabs/use-now.js';
import { useQuotaAccounts } from './context-column.js';
import { StyledLines, useSay } from './lines.js';
import { localClock, quotaTableLines } from './quota-table.js';

/**
 * The section "Cota por conta" (variant `drawCotas` of the mockup, N403) as a piece a tab can
 * draw: the accounts of `stores.quotas` with the windows of 5 hours and 7 days. [proposta] It is
 * not in `ui.usage.sections` yet: that list is in the architecture (section 5.12, N228), so adding
 * a `quotas` name to it waits for the owner. The Usage tab only has to put this component in
 * `parts` the day the name exists.
 */

export interface QuotaSectionProps {
  readonly stores: DaemonStores;
  readonly width: number;
  readonly control: SectionControl;
  /** The clock of the screen (epoch ms). */
  readonly now: () => number;
}

export function QuotaSection(props: QuotaSectionProps): ReactNode {
  const say = useSay();
  const accounts = useQuotaAccounts(props.stores);
  const now = useNow(props.now, true, 20_000);
  // The header of the section is the `Section`'s own: the table is drawn without its title line.
  const rows = quotaTableLines(accounts, false, {
    now,
    width: props.width,
    say,
    clock: localClock,
  }).slice(1);
  return (
    <Section
      id="usage.quotas"
      title={say('variants.quota.title')}
      right={localClock(now)}
      width={props.width}
      control={props.control}
    >
      <StyledLines lines={rows} />
    </Section>
  );
}
