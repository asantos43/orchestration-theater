// SPDX-License-Identifier: MPL-2.0
import { useTranslation } from 'react-i18next';

/** A line of text where the tab has nothing to show (no scenario, `browser.screen.mode: off`). */
export function BrowserNote(props: { readonly text: string }) {
  return <p className="cmp">{props.text}</p>;
}

export interface BrowserBarProps {
  /** Who holds the page now. */
  readonly holder: 'agent' | 'producer';
  readonly canTake: boolean;
  readonly canGive: boolean;
  /** `browser.screen.mode: view`: the screen is only to look at. */
  readonly view: boolean;
  readonly onTake: () => void;
  readonly onRelease: () => void;
}

/** `.rowbar` of the "2. Navegador" screen of the mockup: who has the control, and the two buttons. */
export function BrowserBar(props: BrowserBarProps) {
  const { t } = useTranslation();
  const holders = ['agent', 'producer'] as const;
  return (
    <div className="rowbar">
      <span className="muted" style={{ fontSize: '12.5px' }}>
        {t('browser.control')}
      </span>
      <div className="seg ro">
        {holders.map((holder) => (
          <button key={holder} className={holder === props.holder ? 'on' : undefined}>
            {t(`browser.holder.${holder}`)}
          </button>
        ))}
      </div>
      <button
        className="btn sm"
        disabled={!props.canTake}
        title={props.view ? t('browser.viewOnly') : undefined}
        onClick={props.onTake}
      >
        {t('browser.take')}
      </button>
      <button className="btn sm" disabled={!props.canGive} onClick={props.onRelease}>
        {t('browser.release')}
      </button>
    </div>
  );
}
