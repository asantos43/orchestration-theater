// SPDX-License-Identifier: MPL-2.0
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SAMPLE_BUNDLES } from '../../sample.js';
import { BundlesTable, type BundleRowView, type SignatureView } from './bundles-table.js';

const SIGNATURE: Readonly<Record<'valid' | 'absent' | 'invalid', SignatureView>> = {
  valid: 'verified',
  absent: 'absent',
  invalid: 'invalid',
};

/** The tab "Bundles" of the mockup over the example data (the `sample` data mode). */
export function SampleBundles() {
  const { t } = useTranslation();
  const [items, setItems] = useState(() => SAMPLE_BUNDLES.map((bundle) => ({ ...bundle })));
  const [note, setNote] = useState<string | undefined>(undefined);

  const rows: BundleRowView[] = items.map((bundle) => ({
    id: bundle.id,
    version: bundle.version,
    signature: SIGNATURE[bundle.signature],
    scope: t(`bundles.sample.${bundle.id}.scope`),
    content: t(`bundles.sample.${bundle.id}.content`),
    on: bundle.on,
  }));

  return (
    <BundlesTable
      rows={rows}
      onInstall={() => {
        setNote(t('bundles.sample.install'));
      }}
      onAction={(action, row) => {
        setNote(undefined);
        if (action === 'toggle') {
          setItems((before) =>
            before.map((item) => (item.id === row.id ? { ...item, on: !item.on } : item)),
          );
        } else if (action === 'remove') {
          setItems((before) => before.filter((item) => item.id !== row.id));
        } else if (action === 'update') {
          setNote(t('bundles.sample.upToDate', { id: row.id }));
        }
      }}
      panel={note === undefined ? null : <div className="note info">{note}</div>}
    />
  );
}
