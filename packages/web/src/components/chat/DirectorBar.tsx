// SPDX-License-Identifier: MPL-2.0
import { directorCommandOf, directorPickerModel, type DirectorPickView } from '@otheater/client';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { chatTranslate, errorText, type ChatTranslate } from './texts.js';

export interface DirectorBarProps {
  readonly view: DirectorPickView | undefined;
  /** Runs a line of `/director`, `/model` or `/effort`. */
  readonly run: (line: string) => Promise<void>;
  /** How many messages of the Producer wait for the Director. */
  readonly queued: number;
  readonly onFailure: (message: string) => void;
}

type MenuId = 'model' | 'effort';

/**
 * The line of the Director under the text box (`.dwrap`, the mockup's): the model and the effort as
 * two menus, the Executor as a chip that opens the Director selector (N242), and what is pending.
 * It reads what `/director` answers and acts through `/director`, `/model` and `/effort`, the same
 * commands the TUI picker sends, so the two give the same result and no route is needed.
 */
export function DirectorBar(props: DirectorBarProps) {
  const { t } = useTranslation();
  const translate = t as ChatTranslate;
  const { view, run } = props;
  const [menu, setMenu] = useState<MenuId | undefined>(undefined);
  const [dialog, setDialog] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (menu === undefined) return undefined;
    const outside = (event: MouseEvent): void => {
      if (root.current !== null && !root.current.contains(event.target as Node)) setMenu(undefined);
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setMenu(undefined);
    };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [menu]);

  useEffect(() => {
    if (!dialog) return undefined;
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setDialog(false);
    };
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('keydown', escape);
    };
  }, [dialog]);

  const pick = (line: string | undefined): void => {
    setMenu(undefined);
    setDialog(false);
    if (line === undefined) return;
    run(line).catch((error: unknown) => {
      props.onFailure(errorText(error));
    });
  };

  const current = view?.current ?? null;
  const picker =
    view === undefined ? undefined : directorPickerModel(view, chatTranslate(translate));
  const options = picker?.stepAt(0, [])?.options ?? [];
  const onOption = (id: string): boolean =>
    current !== null &&
    (id === `executor:${current.executor}` ||
      id === `model:${current.model}` ||
      (current.effort !== null && id === `effort:${current.effort}`));

  const menuOf = (id: MenuId, values: readonly string[], now: string | null) => (
    <div className={menu === id ? 'menu open' : 'menu'}>
      <button
        type="button"
        className="chip"
        aria-haspopup="menu"
        aria-expanded={menu === id}
        disabled={values.length === 0}
        onClick={() => {
          setMenu(menu === id ? undefined : id);
        }}
      >
        {t(`chat.dwrap.${id}`)}: {now === null || now === '' ? t('chat.dwrap.unset') : now} ▾
      </button>
      <div className="menu-pop" role="menu">
        <div className="hd">{t(`chat.dwrap.${id}Menu`)}</div>
        {values.map((value) => (
          <button
            key={value}
            type="button"
            role="menuitemradio"
            aria-checked={value === now}
            onClick={() => {
              pick(directorCommandOf(`${id}:${value}`));
            }}
          >
            {value === now ? '✓ ' : ''}
            {value}
          </button>
        ))}
        <div className="ft">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              pick(directorCommandOf('default'));
            }}
          >
            {t('chat.directorPicker.default')}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="dwrap" ref={root}>
      <span>{t('chat.dwrap.director')}</span>
      {view === undefined ? (
        <span>{t('chat.dwrap.none')}</span>
      ) : (
        <>
          {menuOf('model', view.models, current?.model ?? null)}
          {menuOf('effort', view.efforts, current?.effort ?? null)}
          <button
            type="button"
            className="chip"
            onClick={() => {
              setMenu(undefined);
              setDialog(true);
            }}
          >
            {current === null ? t('chat.dwrap.pick') : current.executor}
          </button>
          {current === null ? null : (
            <span className={view.overridden ? 'badge info' : 'badge'}>
              {t(
                view.overridden
                  ? 'chat.directorFooter.source.override'
                  : 'chat.directorFooter.source.default',
              )}
            </span>
          )}
          {view.pending ? <span className="badge warn">{t('chat.dwrap.pending')}</span> : null}
          {view.session === 'asleep' ? (
            <span className="badge">{t('chat.director.asleep')}</span>
          ) : null}
        </>
      )}
      <span className="sp" />
      {props.queued > 0 ? <span>{t('chat.queue.count', { n: props.queued })}</span> : null}
      {dialog && view !== undefined ? (
        <div
          className="chat-ovl"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDialog(false);
          }}
        >
          <div
            className="dlg"
            role="dialog"
            aria-modal="true"
            aria-label={t('chat.directorPicker.title')}
          >
            <div className="dlg-h">
              <h2>{t('chat.directorPicker.title')}</h2>
              <button
                type="button"
                className="ib"
                aria-label={t('chat.dwrap.close')}
                title={t('chat.dwrap.close')}
                onClick={() => {
                  setDialog(false);
                }}
              >
                ×
              </button>
            </div>
            <div className="dlg-b">
              {options.map((option) => (
                <div key={option.id} className={onOption(option.id) ? 'dopt on' : 'dopt'}>
                  <button
                    type="button"
                    onClick={() => {
                      pick(directorCommandOf(option.id));
                    }}
                  >
                    {option.label}
                  </button>
                </div>
              ))}
            </div>
            <div className="dlg-f">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setDialog(false);
                }}
              >
                {t('chat.dwrap.close')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
