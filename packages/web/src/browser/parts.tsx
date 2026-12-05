// SPDX-License-Identifier: MPL-2.0
import { useState, type ReactNode } from 'react';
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
  /** The "Indicar elemento" button (P16 part 2): left out when the screen cannot indicate. */
  readonly indicate?: {
    readonly on: boolean;
    readonly disabled: boolean;
    readonly onToggle: () => void;
  };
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
      {props.indicate === undefined ? null : (
        <>
          <span className="sp" />
          <button
            className={props.indicate.on ? 'btn sm pri' : 'btn sm'}
            aria-pressed={props.indicate.on}
            disabled={props.indicate.disabled}
            data-act="br-ind"
            onClick={props.indicate.onToggle}
          >
            {props.indicate.on ? t('browser.indicate.on') : t('browser.indicate.off')}
          </button>
        </>
      )}
    </div>
  );
}

/**
 * A card of the mockup (`.card > h3 + .cb`) that folds on a click on its title, with its own state:
 * the tab's cards are not kept in the layout, so it needs no store.
 */
export function FoldCard(props: {
  readonly title: ReactNode;
  readonly aside?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const [closed, setClosed] = useState(false);
  const classes = ['card', props.className, closed ? 'closed' : undefined]
    .filter((c) => c !== undefined)
    .join(' ');
  return (
    <div className={classes}>
      <h3
        onClick={(event) => {
          if ((event.target as Element).closest('button,select,.switch') !== null) return;
          setClosed((was) => !was);
        }}
      >
        <span className="chev">▾</span>
        {props.title}
        {props.aside === undefined ? null : <span className="r">{props.aside}</span>}
      </h3>
      <div className="cb">{props.children}</div>
    </div>
  );
}

/** One element of the card "Indicações (web_element)": what the mockup's `.ind-row` shows. */
export interface IndicationRow {
  readonly key: number;
  readonly selector: string;
  readonly text: string;
  readonly where: string;
  readonly tag: string;
  readonly comment: string;
  readonly sent: boolean;
}

/**
 * The card "Indicações (web_element)" of the mockup: each element the Producer indicated, a comment
 * that goes with it to the chat, and the two buttons. "Enviar ao chat" puts it in the tray of the
 * chat (`I<n>`); it goes with the next message.
 */
export function IndicationsCard(props: {
  readonly rows: readonly IndicationRow[];
  readonly onComment: (key: number, text: string) => void;
  readonly onSend: (key: number) => void;
  readonly onRemove: (key: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <FoldCard
      className="br-ind-card"
      title={t('browser.indications.title')}
      aside={t('browser.indications.count', { count: props.rows.length })}
    >
      <>
        {props.rows.length === 0 ? (
          <div className="faint" style={{ fontSize: '12.5px' }}>
            {t('browser.indications.empty')}
          </div>
        ) : (
          props.rows.map((row) => (
            <div key={row.key} className="ind-row">
              <div className="thumb" title={row.tag}>
                <i className={row.tag === 'input' || row.tag === 'textarea' ? 'l' : undefined} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="mono" style={{ fontSize: '12px', overflowWrap: 'anywhere' }}>
                  {row.selector}
                </div>
                <div className="muted">
                  {row.text === '' ? '' : `\u201c${row.text}\u201d \u00b7 `}
                  {row.where}
                </div>
                <input
                  className="in"
                  aria-label={t('browser.indications.comment')}
                  placeholder={t('browser.indications.comment')}
                  value={row.comment}
                  disabled={row.sent}
                  onChange={(event) => {
                    props.onComment(row.key, event.target.value);
                  }}
                />
              </div>
              <div className="actions">
                <button
                  className="btn pri sm"
                  data-act="ind-send"
                  disabled={row.sent}
                  onClick={() => {
                    props.onSend(row.key);
                  }}
                >
                  {row.sent ? t('browser.indications.sent') : t('browser.indications.send')}
                </button>
                <button
                  className="btn ghost sm"
                  data-act="ind-del"
                  onClick={() => {
                    props.onRemove(row.key);
                  }}
                >
                  {t('browser.indications.remove')}
                </button>
              </div>
            </div>
          ))
        )}
      </>
    </FoldCard>
  );
}
