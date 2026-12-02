// SPDX-License-Identifier: MPL-2.0
import { useTranslation } from 'react-i18next';
import { useOptionalKeymapUi } from './KeymapProvider.js';

/** The magnifying glass of the mockup's chat header (`#pal-open`): it opens the palette. */
export function PaletteButton() {
  const { t } = useTranslation();
  const ui = useOptionalKeymapUi();
  const key = ui?.labelOf('palette.open') ?? '';
  return (
    <button
      type="button"
      className="ib"
      id="pal-open"
      title={key === '' ? t('palette.open') : t('palette.openWithKey', { key })}
      aria-label={t('palette.open')}
      disabled={ui === undefined}
      onClick={ui?.openPalette}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="11" cy="11" r="6" />
        <path d="m20 20-4.2-4.2" />
      </svg>
    </button>
  );
}
