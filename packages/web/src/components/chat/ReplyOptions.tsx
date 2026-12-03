// SPDX-License-Identifier: MPL-2.0
import { replyOptionText, type ReplyOption, type ReplyOptions as List } from '@otheater/client';
import { useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { errorText } from './texts.js';

export interface ReplyOptionsProps {
  /** The numbered list the last reply of the Director ends with (`replyOptionsOf`). */
  readonly list: List;
  /** Sends the pick as a message of the Producer (`2. Open the play`); throws when it cannot. */
  readonly onPick: (text: string) => void;
}

/**
 * The options of the last reply (issue #570, part 2, N421): the numbered list at the end of the
 * reply as buttons under it, in the look of the decision card. A click, or a digit or the arrows
 * and Enter inside the list, sends the number and the label of the option as a message; another
 * answer is written in the box, as always. It goes away when the Producer sends anything, and with
 * `ui.chat.options: text` the list is only the text of the reply. [proposta]
 */
export function ReplyOptions(props: ReplyOptionsProps) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | undefined>(undefined);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const { options } = props.list;

  const pick = (option: ReplyOption): void => {
    try {
      props.onPick(replyOptionText(option));
      setError(undefined);
    } catch (failure) {
      setError(errorText(failure));
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const digit = /^[1-9]$/u.test(event.key) ? Number(event.key) : 0;
    const chosen = options.find((option) => option.number === digit);
    if (chosen !== undefined) {
      event.preventDefault();
      pick(chosen);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const at = buttons.current.findIndex((button) => button === document.activeElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const next = (at + step + options.length) % options.length;
    buttons.current[at < 0 ? 0 : next]?.focus();
  };

  return (
    <div className="decision reply-options" data-reply-options={props.list.entryId}>
      <h4>{t('chat.options.title')}</h4>
      <div
        className="opts col"
        role="listbox"
        aria-label={t('chat.options.title')}
        onKeyDown={onKeyDown}
      >
        {options.map((option, index) => (
          <button
            key={option.number}
            ref={(button) => {
              buttons.current[index] = button;
            }}
            type="button"
            role="option"
            aria-selected={false}
            className="btn chat-opt"
            onClick={() => {
              pick(option);
            }}
          >
            <span>{`${String(option.number)}. ${option.label}`}</span>
            {option.description === '' ? null : <small>{option.description}</small>}
          </button>
        ))}
      </div>
      <div className="chat-foot">
        {error === undefined ? null : <span className="chat-err">{error}</span>}
        <span className="sp" />
        <span className="chat-prog">{t('chat.options.hint')}</span>
      </div>
    </div>
  );
}
