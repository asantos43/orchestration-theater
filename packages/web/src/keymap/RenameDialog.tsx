// SPDX-License-Identifier: MPL-2.0
import { useEffect, useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';

export interface RenameDialogProps {
  /** The name the scenario has now. */
  readonly name: string;
  /** What went wrong with the last try, already in the language of the person. */
  readonly failure?: string | undefined;
  readonly busy: boolean;
  readonly onSubmit: (name: string) => void;
  readonly onClose: () => void;
}

/**
 * The dialog of `scenarios.rename` (P10 of docs/32), in the look of the mockup's dialogs
 * (`.ovl > .dlg`, with `.dlg-h`, `.dlg-b` and `.dlg-f`). [proposta] It is the same dialog the
 * palette and the key open; it asks for the new name and nothing else.
 */
export function RenameDialog(props: RenameDialogProps) {
  const { t } = useTranslation();
  const [value, setValue] = useState(props.name);
  const input = useRef<HTMLInputElement>(null);
  const trimmed = value.trim();
  const unchanged = trimmed === props.name;

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const submit = (event?: SyntheticEvent) => {
    event?.preventDefault();
    if (trimmed === '' || props.busy) return;
    props.onSubmit(trimmed);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      props.onClose();
    }
  };

  return (
    <div
      className="ovl on"
      id="rename-ovl"
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
      onKeyDown={onKeyDown}
    >
      <form
        className="dlg"
        role="dialog"
        aria-modal="true"
        aria-label={t('rename.title')}
        onSubmit={submit}
      >
        <div className="dlg-h">
          <h2>{t('rename.title')}</h2>
          <button
            className="ib"
            type="button"
            title={t('rename.close')}
            aria-label={t('rename.closeLabel')}
            onClick={props.onClose}
          >
            ×
          </button>
        </div>
        <div className="dlg-b">
          <div className="form" style={{ gridTemplateColumns: '1fr' }}>
            <label>
              {t('rename.label')}
              <small>{t('rename.hint')}</small>
              <input
                className="in"
                id="rename-name"
                ref={input}
                value={value}
                maxLength={256}
                autoComplete="off"
                onChange={(event) => {
                  setValue(event.target.value);
                }}
              />
            </label>
          </div>
          {props.failure === undefined ? null : (
            <div className="note err" role="alert">
              <span>{props.failure}</span>
            </div>
          )}
        </div>
        <div className="dlg-f">
          <button className="btn" type="button" onClick={props.onClose}>
            {t('rename.cancel')}
          </button>
          <button
            className="btn pri"
            type="submit"
            id="rename-go"
            disabled={trimmed === '' || props.busy || unchanged}
          >
            {t('rename.go')}
          </button>
        </div>
      </form>
    </div>
  );
}
